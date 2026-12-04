ALTER TABLE "annotation_changeset_ops"
  ADD COLUMN IF NOT EXISTS "applied_revision_id" uuid,
  ADD COLUMN IF NOT EXISTS "applied_delta" jsonb;
--> statement-breakpoint
ALTER TABLE "annotation_changeset_images"
  ADD COLUMN IF NOT EXISTS "scan_status" text,
  ADD COLUMN IF NOT EXISTS "confirmed_revision_id" uuid;
--> statement-breakpoint
-- The old audit chain records one revision per op, including undo revisions.
WITH applied AS (
  SELECT DISTINCT ON (op_id) op_id, id, delta
  FROM annotation_revisions
  WHERE op_id IS NOT NULL AND source <> 'revert'
  ORDER BY op_id, sequence DESC
)
UPDATE annotation_changeset_ops o
SET applied_revision_id = coalesce(o.applied_revision_id, r.id),
    applied_delta = coalesce(o.applied_delta, r.delta)
FROM applied r
WHERE r.op_id = o.id AND (o.applied_revision_id IS NULL OR o.applied_delta IS NULL);
--> statement-breakpoint
-- Preserve older scan decisions. Only a single, fully attributed commit
-- against the original base can own a historical scan for whole-image undo.
WITH revisions AS (
  SELECT DISTINCT ON (r.changeset_id, r.image_id)
    r.changeset_id, r.image_id, r.id, r.parent_revision_id, r.source, r.complete, r.op_id, r.delta,
    count(*) FILTER (WHERE r.source <> 'revert')
      OVER (PARTITION BY r.changeset_id, r.image_id) AS applications,
    bool_or(r.source <> 'revert' AND r.complete)
      OVER (PARTITION BY r.changeset_id, r.image_id) AS confirmed
  FROM annotation_revisions r
  WHERE r.changeset_id IS NOT NULL
  ORDER BY r.changeset_id, r.image_id, r.sequence DESC
), operations AS (
  SELECT changeset_id, image_id,
    bool_or(status = 'pending') AS pending,
    bool_or(status = 'applied') AS applied,
    bool_or(status = 'reverted') AS reverted,
    bool_and(status = 'rejected') AS rejected,
    bool_and(status = 'applied' AND applied_revision_id IS NOT NULL AND applied_delta = delta) AS fully_applied_as_is,
    count(DISTINCT applied_revision_id) AS applied_revisions,
    array_agg(DISTINCT applied_revision_id) FILTER (WHERE applied_revision_id IS NOT NULL) AS applied_ids
  FROM annotation_changeset_ops
  GROUP BY changeset_id, image_id
), scans AS (
  SELECT i.changeset_id, i.image_id,
    CASE
      WHEN (r.source = 'revert' OR o.reverted) AND NOT coalesce(o.applied, false)
        AND NOT coalesce(o.pending, false) THEN 'reverted'
      WHEN o.pending THEN 'pending'
      WHEN r.confirmed THEN 'confirmed'
      WHEN o.rejected THEN 'rejected'
      WHEN o.changeset_id IS NULL AND (
        coalesce(a.complete, false) OR a.revision_id IS DISTINCT FROM i.base_revision_id
      ) THEN 'rejected'
      ELSE 'pending'
    END AS status,
    CASE
      WHEN r.source <> 'revert' AND r.complete AND r.applications = 1
        AND r.parent_revision_id IS NOT DISTINCT FROM i.base_revision_id
        AND (
          (o.changeset_id IS NULL AND r.op_id IS NULL AND r.delta = '{"before":[],"after":[]}'::jsonb) OR
          (o.fully_applied_as_is AND o.applied_revisions = 1 AND r.id = ANY (o.applied_ids))
        )
      THEN r.id
    END AS confirmed_revision_id
  FROM annotation_changeset_images i
  JOIN annotation_changesets b ON b.id = i.changeset_id
  LEFT JOIN annotations a ON a.image_id = i.image_id AND a.model_id = b.model_id
  LEFT JOIN revisions r ON r.changeset_id = i.changeset_id AND r.image_id = i.image_id
  LEFT JOIN operations o ON o.changeset_id = i.changeset_id AND o.image_id = i.image_id
  WHERE i.full_scan AND i.scan_status IS NULL
)
UPDATE annotation_changeset_images i
SET scan_status = s.status,
    confirmed_revision_id = CASE WHEN s.status = 'confirmed' THEN s.confirmed_revision_id END
FROM scans s
WHERE i.changeset_id = s.changeset_id AND i.image_id = s.image_id;
--> statement-breakpoint
DO $$
DECLARE
  fk_image text := 'annotation_changeset_images_confirmed_revision_id_annotation_revisions_id_fk';
  fk_op text := 'annotation_changeset_ops_applied_revision_id_annotation_revisions_id_fk';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'annotation_changeset_images'::regclass
      AND conname = fk_image::name
  ) THEN
    EXECUTE format(
      'ALTER TABLE annotation_changeset_images ADD CONSTRAINT %I FOREIGN KEY (confirmed_revision_id) REFERENCES annotation_revisions (id)',
      fk_image
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'annotation_changeset_ops'::regclass
      AND conname = fk_op::name
  ) THEN
    EXECUTE format(
      'ALTER TABLE annotation_changeset_ops ADD CONSTRAINT %I FOREIGN KEY (applied_revision_id) REFERENCES annotation_revisions (id)',
      fk_op
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'annotation_changeset_images'::regclass
      AND conname = 'changeset_image_scan_status'
  ) THEN
    ALTER TABLE annotation_changeset_images ADD CONSTRAINT changeset_image_scan_status CHECK (
      (NOT full_scan AND scan_status IS NULL) OR
      (full_scan AND scan_status IS NOT NULL AND scan_status IN ('pending', 'confirmed', 'rejected', 'reverted'))
    );
  END IF;
END;
$$;
--> statement-breakpoint
-- Keep historical trial configuration with its existing job and snapshot.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'training_jobs'
      AND column_name = 'overlay'
  ) THEN
    ALTER TABLE "training_jobs" RENAME COLUMN "overlay" TO "legacy_trial_config";
  END IF;
END;
$$;--> statement-breakpoint
-- Preserve legacy AI output as reviewable changes. Canonical rows and their
-- revision chains are untouched, including incomplete annotations.
WITH legacy AS (
  SELECT DISTINCT ON (r.image_id, r.model_id)
    r.*,
    (r.definition->'scope' IS NULL OR r.definition->'scope' = 'null'::jsonb) AS full_scan,
    md5('legacy-annotation-run:' || r.id)::uuid AS batch_id
  FROM annotation_runs r
  LEFT JOIN annotations a ON a.image_id = r.image_id AND a.model_id = r.model_id
  WHERE r.status = 'succeeded' AND r.result IS NOT NULL
    AND a.image_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM annotation_changesets b
      JOIN annotation_changeset_images i ON i.changeset_id = b.id
      WHERE b.model_id = r.model_id AND b.frozen
        AND i.image_id = r.image_id AND i.full_scan
    )
    -- Modern scoped sweeps already have their own frozen changeset.
    AND NOT EXISTS (
      SELECT 1 FROM annotation_changesets b
      JOIN annotation_changeset_images i ON i.changeset_id = b.id
      WHERE b.id::text = r.result->>'changesetId'
        AND b.model_id = r.model_id AND b.frozen AND i.image_id = r.image_id
    )
  ORDER BY r.image_id, r.model_id, r.created_at DESC, r.id DESC
), inserted AS (
  INSERT INTO annotation_changesets (id, model_id, title, actor, instructions_hash, frozen, created_at)
  SELECT batch_id, model_id, '', 'legacy-annotation-run',
    encode(sha256(convert_to(coalesce((definition #> '{config,rules}')::text, '""'), 'UTF8')), 'hex'),
    true, created_at
  FROM legacy
  ON CONFLICT (id) DO NOTHING
  RETURNING id
), members AS (
  INSERT INTO annotation_changeset_images (changeset_id, image_id, base_revision_id, full_scan, scan_status)
  SELECT batch_id, image_id, NULL, full_scan, CASE WHEN full_scan THEN 'pending' END
  FROM legacy JOIN inserted ON inserted.id = legacy.batch_id
  RETURNING changeset_id, image_id
)
INSERT INTO annotation_changeset_ops (id, changeset_id, image_id, op, delta)
SELECT md5(m.changeset_id::text || ':' || box.position)::uuid,
  m.changeset_id, m.image_id,
  jsonb_build_object('type', 'add', 'box', box.value) ||
    CASE WHEN (r.result->'uncertainIds') ? (box.value->>'id')
      THEN '{"uncertain":true}'::jsonb ELSE '{}'::jsonb END,
  jsonb_build_object('before', '[]'::jsonb, 'after', jsonb_build_array(box.value))
FROM members m
JOIN legacy r ON r.batch_id = m.changeset_id
CROSS JOIN LATERAL jsonb_array_elements(r.result #> '{document,instances}')
  WITH ORDINALITY AS box(value, position)
ORDER BY r.created_at, r.id, box.position;
