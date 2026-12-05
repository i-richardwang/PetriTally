-- Preflight: abort before any schema or data change if any experiment mixes models.
DO $$
DECLARE
  mixed_experiments text;
BEGIN
  SELECT string_agg(experiment_id::text, ', ' ORDER BY experiment_id)
  INTO mixed_experiments
  FROM (
    SELECT experiment_id FROM experiment_observations
    GROUP BY experiment_id HAVING count(DISTINCT model_id) > 1
  ) AS mixed;
  IF mixed_experiments IS NOT NULL THEN
    RAISE EXCEPTION 'Mixed observation models in experiments: %', mixed_experiments;
  END IF;
END $$;
--> statement-breakpoint
-- 1. Experiment model binding, version pinning, and archive lifecycle.
ALTER TABLE "models" DROP COLUMN "task";
--> statement-breakpoint
ALTER TABLE "experiments" ADD COLUMN "model_id" text;
--> statement-breakpoint
ALTER TABLE "experiments" ADD COLUMN "pinned_version_id" text;
--> statement-breakpoint
ALTER TABLE "experiments" ADD COLUMN "archived_at" timestamp with time zone;
--> statement-breakpoint
-- Models are normally seeded after migrations. A legacy database containing
-- experiments but no models needs a valid binding before NOT NULL is enforced.
INSERT INTO models (id, name, classes, counted_classes, area, annotation)
SELECT 'seed-detector',
       'Seed germination',
       '["ungerminated", "germinated", "empty", "dead"]',
       '["ungerminated", "germinated", "dead"]',
       'dish',
       '{"coreSize": 512, "halo": 32, "displayScale": 1, "instructions": "Identify the object, then its state, then its box. Box every visible seed\nseparately, whatever its state, and give each box one of four states. A seed is\ngerminated when a radicle or shoot has visibly broken through its coat, or when\nit shows discernible swollen, plump, globular, or clustered developing tissue,\nincluding early development (a long sprout is not required; roundness,\nwhiteness, or size alone is insufficient), and stays germinated whatever becomes\nof it. A seed that has not germinated is empty when its coat holds no embryo,\nflat or hollow with nothing filling it (paleness or translucence alone is\ninsufficient); dead when its embryo has visibly died, darkened, collapsed, or is\nrotting; and ungerminated otherwise (identifiable ordinary seed morphology\nwithout discernible growth). Mark a box uncertain when its state, outline, or\ncount cannot be told from the pixels; draw no box where a seed is more likely\nabsent. Enclose the complete visible seed body tightly together with any\nradicle, shoot, or developing tissue belonging to it, keeping pale or thin coats\nand tips before minimizing background. Seeds include opaque brown/gold, thin,\nelongated, and pale yellow/translucent bodies with a coherent outline; exclude\npaper fibers, folds, glare, and debris. Separate distinguishable touching seeds\nat different angles; their rectangles may overlap naturally. Do not force an\nexpected count or mechanically shrink, expand, or pad boxes."}'
WHERE EXISTS (SELECT 1 FROM experiments) AND NOT EXISTS (SELECT 1 FROM models);
--> statement-breakpoint
UPDATE experiments AS e
SET model_id = coalesce(
  (SELECT o.model_id FROM experiment_observations AS o
   WHERE o.experiment_id = e.id ORDER BY o.observed_on, o.id LIMIT 1),
  (SELECT id FROM models ORDER BY (id = 'seed-detector') DESC, id LIMIT 1)
);
--> statement-breakpoint
ALTER TABLE "experiments" ALTER COLUMN "model_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_pinned_version_fk" FOREIGN KEY ("pinned_version_id","model_id") REFERENCES "public"."model_versions"("id","model_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "experiments_model_idx" ON "experiments" USING btree ("model_id");
--> statement-breakpoint
CREATE INDEX "experiments_archived_idx" ON "experiments" USING btree ("archived_at");
--> statement-breakpoint
ALTER TABLE "experiment_observations" DROP COLUMN "model_id";
--> statement-breakpoint
-- 2. Unified model corpus, tags, and non-null sample splits.
CREATE TABLE "model_sample_tag_items" (
	"tag_id" uuid NOT NULL,
	"model_id" text NOT NULL,
	"image_id" text NOT NULL,
	CONSTRAINT "model_sample_tag_items_tag_id_image_id_pk" PRIMARY KEY("tag_id","image_id")
);
--> statement-breakpoint
CREATE TABLE "model_sample_tags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"model_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "model_sample_tags_id_model" UNIQUE("id","model_id"),
	CONSTRAINT "model_sample_tags_name_check" CHECK ("model_sample_tags"."name" = btrim("model_sample_tags"."name") and length("model_sample_tags"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "model_samples" (
	"model_id" text NOT NULL,
	"image_id" text NOT NULL,
	"filename" text NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	"split" text,
	CONSTRAINT "model_samples_model_id_image_id_pk" PRIMARY KEY("model_id","image_id")
);
--> statement-breakpoint
ALTER TABLE "model_sample_tag_items" ADD CONSTRAINT "tag_items_tag_fk" FOREIGN KEY ("tag_id","model_id") REFERENCES "public"."model_sample_tags"("id","model_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_sample_tag_items" ADD CONSTRAINT "tag_items_sample_fk" FOREIGN KEY ("model_id","image_id") REFERENCES "public"."model_samples"("model_id","image_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_sample_tags" ADD CONSTRAINT "model_sample_tags_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_samples" ADD CONSTRAINT "model_samples_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_samples" ADD CONSTRAINT "model_samples_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "tag_items_sample_idx" ON "model_sample_tag_items" USING btree ("model_id","image_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "model_sample_tags_name" ON "model_sample_tags" USING btree ("model_id",lower("name"));
--> statement-breakpoint
CREATE INDEX "model_samples_image_idx" ON "model_samples" USING btree ("image_id");
--> statement-breakpoint
CREATE INDEX "model_samples_split_idx" ON "model_samples" USING btree ("model_id","split");
--> statement-breakpoint
INSERT INTO model_sample_tags (id, model_id, name, created_at)
SELECT id, model_id, name, created_at FROM datasets;
--> statement-breakpoint
WITH memberships AS (
  SELECT d.model_id, i.* FROM dataset_images i JOIN datasets d ON d.id = i.dataset_id
), history AS (
  SELECT model_id, image_id, split FROM memberships
  UNION ALL
  SELECT model_id, image_id, split FROM dataset_snapshot_images
), splits AS (
  SELECT model_id, image_id, CASE WHEN bool_or(split = 'train') THEN 'train'
    WHEN bool_or(split = 'val') THEN 'val' END AS split
  FROM history GROUP BY model_id, image_id
)
INSERT INTO model_samples (model_id, image_id, filename, added_at, split)
SELECT DISTINCT ON (m.model_id, m.image_id)
  m.model_id, m.image_id, m.filename, m.added_at, s.split
FROM memberships m JOIN splits s USING (model_id, image_id)
ORDER BY m.model_id, m.image_id, m.added_at, m.dataset_id;
--> statement-breakpoint
-- Deterministically assign any unassigned members while ensuring both sides exist
-- when there are enough eligible images. Explicit and historical splits stay fixed.
WITH assigned AS (
  SELECT model_id, bool_or(split = 'train') AS train, bool_or(split = 'val') AS val
  FROM model_samples GROUP BY model_id
), candidates AS (
  SELECT s.model_id, image_id, a.train, a.val,
    row_number() OVER (PARTITION BY s.model_id ORDER BY image_id) AS pos,
    count(*) OVER (PARTITION BY s.model_id) AS total
  FROM model_samples s JOIN assigned a USING (model_id) WHERE s.split IS NULL
)
UPDATE model_samples s SET split = CASE
  WHEN NOT coalesce(c.train,false) AND c.pos = 1 THEN 'train'
  WHEN NOT coalesce(c.val,false) AND c.pos = c.total THEN 'val'
  WHEN ('x' || left(c.image_id,8))::bit(32)::bigint % 5 = 0 THEN 'val' ELSE 'train' END
FROM candidates c WHERE s.model_id = c.model_id AND s.image_id = c.image_id;
--> statement-breakpoint
ALTER TABLE "model_samples" ALTER COLUMN "split" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "model_samples" ADD CONSTRAINT "model_samples_split_check" CHECK ("model_samples"."split" in ('train', 'val'));
--> statement-breakpoint
INSERT INTO model_sample_tag_items (tag_id, model_id, image_id)
SELECT i.dataset_id, d.model_id, i.image_id FROM dataset_images i JOIN datasets d ON d.id = i.dataset_id;
--> statement-breakpoint
ALTER TABLE "training_jobs" ADD COLUMN "scope_label" text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE training_jobs j SET scope_label = d.name
FROM dataset_snapshots s JOIN datasets d ON d.id = s.dataset_id
WHERE j.dataset_snapshot_id = s.id;
--> statement-breakpoint
ALTER TABLE "dataset_snapshots" DROP CONSTRAINT "dataset_snapshots_dataset_id_model_id_datasets_id_model_id_fk";
--> statement-breakpoint
DROP INDEX "dataset_snapshots_dataset_idx";
--> statement-breakpoint
DROP TABLE "dataset_images";
--> statement-breakpoint
DROP TABLE "datasets";
--> statement-breakpoint
ALTER TABLE "dataset_snapshots" DROP COLUMN "dataset_id";
--> statement-breakpoint
-- 3. Photo inbox, images.unclear, annotation schema hygiene, and FK delete guards.
CREATE TABLE "photo_inbox" (
	"owner_id" text NOT NULL,
	"image_id" text NOT NULL,
	"filename" text NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	CONSTRAINT "photo_inbox_owner_id_image_id_pk" PRIMARY KEY("owner_id","image_id")
);
--> statement-breakpoint
-- Memberships had no timestamp. Keep the earliest batch's filename per owner and image.
INSERT INTO photo_inbox (owner_id, image_id, filename, added_at)
SELECT DISTINCT ON (b.owner_id, p.image_id) b.owner_id, p.image_id, p.filename, b.created_at
FROM photo_batch_photos p JOIN photo_batches b ON b.id = p.batch_id
ORDER BY b.owner_id, p.image_id, b.created_at, b.id;
--> statement-breakpoint
ALTER TABLE "photo_inbox" ADD CONSTRAINT "photo_inbox_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "photo_inbox" ADD CONSTRAINT "photo_inbox_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "photo_inbox_image_idx" ON "photo_inbox" USING btree ("image_id");
--> statement-breakpoint
DROP TABLE "photo_batch_photos";
--> statement-breakpoint
DROP TABLE "photo_batches";
--> statement-breakpoint
ALTER TABLE "images" ADD COLUMN "unclear" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE images SET unclear = true FROM unclear_images u WHERE images.id = u.image_id;
--> statement-breakpoint
DROP TABLE "unclear_images";
--> statement-breakpoint
ALTER TABLE "annotation_revisions" DROP CONSTRAINT "revision_source";
--> statement-breakpoint
ALTER TABLE "annotation_runs" DROP CONSTRAINT "annotation_runs_result_check";
--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" DROP CONSTRAINT "changeset_image_scan_status";
--> statement-breakpoint
ALTER TABLE "annotation_changesets" DROP CONSTRAINT "annotation_changesets_model_id_models_id_fk";
--> statement-breakpoint
ALTER TABLE "annotation_revisions" DROP CONSTRAINT "annotation_revisions_op_id_annotation_changeset_ops_id_fk";
--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" DROP CONSTRAINT "annotation_changeset_images_image_id_images_id_fk";
--> statement-breakpoint
ALTER TABLE "experiment_manual_readings" DROP CONSTRAINT "experiment_manual_readings_experiment_id_unit_id_experiment_units_experiment_id_id_fk";
--> statement-breakpoint
ALTER TABLE "experiment_manual_readings" DROP CONSTRAINT "experiment_manual_readings_experiment_id_observation_id_experiment_observations_experiment_id_id_fk";
--> statement-breakpoint
ALTER TABLE "experiment_observation_images" DROP CONSTRAINT "experiment_observation_images_experiment_id_unit_id_experiment_units_experiment_id_id_fk";
--> statement-breakpoint
ALTER TABLE "experiment_observation_images" DROP CONSTRAINT "experiment_observation_images_experiment_id_observation_id_experiment_observations_experiment_id_id_fk";
--> statement-breakpoint
ALTER TABLE "annotation_runs" ADD COLUMN "changeset_id" uuid;
--> statement-breakpoint
UPDATE annotation_runs r SET
  definition = (
    CASE WHEN (definition->'config') ? 'rules'
      THEN jsonb_set(definition,'{config}',((definition->'config') - 'rules') || jsonb_build_object('instructions',definition#>'{config,rules}'))
      ELSE definition
    END
  ) || jsonb_build_object(
    'baseRevisionId', definition->'baseRevisionId',
    'inputUncertainIds', coalesce(nullif(definition->'inputUncertainIds','null'::jsonb),'[]'::jsonb)
  ),
  changeset_id = coalesce(
    (SELECT id FROM annotation_changesets WHERE id::text = lower(r.result->>'changesetId')),
    (SELECT id FROM annotation_changesets WHERE r.status = 'succeeded' AND id::text = lower(r.id))
  );
--> statement-breakpoint
-- Match the legacy 0021 digest before normalizing identifiers and their references.
UPDATE annotation_runs r SET changeset_id=b.id FROM annotation_changesets b
WHERE r.status='succeeded' AND r.changeset_id IS NULL
  AND md5('legacy-annotation-run:' || r.id)=replace(b.id::text,'-','');
--> statement-breakpoint
DELETE FROM annotation_previews p USING annotation_runs r WHERE r.id = p.run_id AND r.status <> 'running';
--> statement-breakpoint
ALTER TABLE "annotation_previews" DROP CONSTRAINT "annotation_previews_run_id_annotation_runs_id_fk";
--> statement-breakpoint
ALTER TABLE "annotation_previews" DROP CONSTRAINT "annotation_previews_run_id_task_id_annotation_tasks_run_id_task_id_fk";
--> statement-breakpoint
ALTER TABLE "annotation_tasks" DROP CONSTRAINT "annotation_tasks_run_id_annotation_runs_id_fk";
--> statement-breakpoint
-- Historical task identifiers are opaque and stay unchanged. Normalize only the run keys.
CREATE FUNCTION pg_temp.rfc4122_uuid(seed text) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT overlay(overlay(md5(seed) placing '5' from 13 for 1) placing '8' from 17 for 1)::uuid
$$;
--> statement-breakpoint
CREATE FUNCTION pg_temp.annotation_run_uuid(value text) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    THEN value::uuid ELSE pg_temp.rfc4122_uuid('annotation-run:' || value) END
$$;
--> statement-breakpoint
ALTER TABLE "annotation_previews" ALTER COLUMN "run_id" SET DATA TYPE uuid USING pg_temp.annotation_run_uuid("run_id");
--> statement-breakpoint
ALTER TABLE "annotation_runs" ALTER COLUMN "id" SET DATA TYPE uuid USING pg_temp.annotation_run_uuid("id");
--> statement-breakpoint
ALTER TABLE "annotation_tasks" ALTER COLUMN "run_id" SET DATA TYPE uuid USING pg_temp.annotation_run_uuid("run_id");
--> statement-breakpoint
ALTER TABLE "annotation_previews" ADD CONSTRAINT "annotation_previews_run_id_annotation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."annotation_runs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "annotation_previews" ADD CONSTRAINT "annotation_previews_run_id_task_id_annotation_tasks_run_id_task_id_fk" FOREIGN KEY ("run_id","task_id") REFERENCES "public"."annotation_tasks"("run_id","task_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "annotation_tasks" ADD CONSTRAINT "annotation_tasks_run_id_annotation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."annotation_runs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "annotation_changesets" ADD CONSTRAINT "annotation_changesets_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "annotation_runs" ADD CONSTRAINT "annotation_runs_changeset_id_annotation_changesets_id_fk" FOREIGN KEY ("changeset_id") REFERENCES "public"."annotation_changesets"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" ADD CONSTRAINT "annotation_changeset_images_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "experiment_manual_readings" ADD CONSTRAINT "experiment_manual_readings_experiment_id_unit_id_experiment_units_experiment_id_id_fk" FOREIGN KEY ("experiment_id","unit_id") REFERENCES "public"."experiment_units"("experiment_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "experiment_manual_readings" ADD CONSTRAINT "experiment_manual_readings_experiment_id_observation_id_experiment_observations_experiment_id_id_fk" FOREIGN KEY ("experiment_id","observation_id") REFERENCES "public"."experiment_observations"("experiment_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "experiment_observation_images" ADD CONSTRAINT "experiment_observation_images_experiment_id_unit_id_experiment_units_experiment_id_id_fk" FOREIGN KEY ("experiment_id","unit_id") REFERENCES "public"."experiment_units"("experiment_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "experiment_observation_images" ADD CONSTRAINT "experiment_observation_images_experiment_id_observation_id_experiment_observations_experiment_id_id_fk" FOREIGN KEY ("experiment_id","observation_id") REFERENCES "public"."experiment_observations"("experiment_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "annotation_changesets" DROP COLUMN "instructions_hash";
--> statement-breakpoint
ALTER TABLE "annotation_revisions" DROP COLUMN "op_id";
--> statement-breakpoint
ALTER TABLE "annotation_runs" DROP COLUMN "tally";
--> statement-breakpoint
ALTER TABLE "annotation_runs" DROP COLUMN "result";
--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" DROP COLUMN "full_scan";
--> statement-breakpoint
ALTER TABLE "training_jobs" DROP COLUMN "legacy_trial_config";
--> statement-breakpoint
ALTER TABLE annotation_revisions DISABLE TRIGGER immutable_annotation_revision;
--> statement-breakpoint
-- Update the full FK graph in one statement. PostgreSQL checks the keys after
-- all data-modifying CTEs finish, including the composite op-to-image key.
WITH remap AS (
  SELECT id, pg_temp.rfc4122_uuid('changeset:' || id) AS replacement
  FROM annotation_changesets WHERE id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
), sets AS (
  UPDATE annotation_changesets s SET id=m.replacement FROM remap m WHERE s.id=m.id
), members AS (
  UPDATE annotation_changeset_images i SET changeset_id=m.replacement FROM remap m WHERE i.changeset_id=m.id
), ops AS (
  UPDATE annotation_changeset_ops o SET changeset_id=m.replacement FROM remap m WHERE o.changeset_id=m.id
), revisions AS (
  UPDATE annotation_revisions r SET changeset_id=m.replacement FROM remap m WHERE r.changeset_id=m.id
)
UPDATE annotation_runs r SET changeset_id=m.replacement FROM remap m WHERE r.changeset_id=m.id;
--> statement-breakpoint
UPDATE annotation_changeset_ops SET id=pg_temp.rfc4122_uuid('changeset-op:' || id)
WHERE id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
--> statement-breakpoint
UPDATE annotation_revisions SET
  source = CASE WHEN source = 'legacy' THEN 'human' ELSE source END,
  actor = CASE WHEN actor IN ('legacy','dataset-import') THEN 'system' ELSE actor END
WHERE source = 'legacy' OR actor IN ('legacy','dataset-import');
--> statement-breakpoint
ALTER TABLE annotation_revisions ENABLE TRIGGER immutable_annotation_revision;
--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "revision_source" CHECK ("annotation_revisions"."source" in ('human','import','revert'));
--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" ADD CONSTRAINT "changeset_image_scan_status" CHECK ("annotation_changeset_images"."scan_status" in ('pending','confirmed','rejected','reverted'));
--> statement-breakpoint
-- 4. Retire traditional-v1, rename snapshots, and normalize YOLO training provenance.
ALTER TABLE "inference_outcomes" DROP CONSTRAINT "inference_outcomes_model_version_id_artifact_digest_model_versions_id_artifact_digest_fk";
--> statement-breakpoint
ALTER TABLE "training_jobs" DROP CONSTRAINT "training_jobs_record_fk",
  DROP CONSTRAINT "training_jobs_published_version_fk";
--> statement-breakpoint
ALTER TABLE "model_versions" DROP CONSTRAINT "model_versions_source_artifact_check",
  DROP CONSTRAINT "model_versions_digest_check",
  DROP CONSTRAINT "model_versions_managed_record_check",
  DROP CONSTRAINT "model_versions_selected_epoch_check",
  DROP CONSTRAINT "model_versions_id_digest",
  DROP CONSTRAINT "model_versions_publication_identity";
--> statement-breakpoint
ALTER TABLE "training_records" DROP CONSTRAINT "training_records_job_input",
  DROP CONSTRAINT "training_records_dataset_check";
--> statement-breakpoint
-- Close retired work without cascading away its attempt history.
UPDATE inference_attempts a SET status='failed', finished_at=now(),
  failure='{"code":"interrupted","message":"Model version retired"}'
FROM model_versions v WHERE v.id=a.model_version_id AND a.status='running' AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin');
--> statement-breakpoint
-- A queued retry can coexist with a successful outcome. Closing the retry as
-- failed would hide that outcome from the experiment reading query.
UPDATE inference_tasks t SET status='succeeded', finished_at=o.recorded_at, error=NULL
FROM inference_outcomes o JOIN model_versions v ON v.id=o.model_version_id
WHERE t.model_version_id=o.model_version_id AND t.image_id=o.image_id
  AND t.status IN ('queued','running') AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin');
--> statement-breakpoint
UPDATE inference_tasks t SET status='failed', finished_at=now(), error='Model version retired'
FROM model_versions v WHERE v.id=t.model_version_id AND t.status IN ('queued','running') AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin');
--> statement-breakpoint
-- A detection-only reading must keep resolving to the version that produced it.
UPDATE experiments e SET pinned_version_id=m.current_version_id
FROM models m JOIN model_versions v ON v.id=m.current_version_id
WHERE e.model_id=m.id AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin')
  AND EXISTS (
    SELECT FROM experiment_observation_images i
    JOIN inference_outcomes o ON o.image_id=i.image_id AND o.model_version_id=v.id
    WHERE i.experiment_id=e.id
      AND NOT EXISTS (SELECT FROM annotations a WHERE a.image_id=i.image_id AND a.model_id=m.id AND a.complete)
      AND NOT EXISTS (SELECT FROM experiment_manual_readings r WHERE
        (r.experiment_id,r.unit_id,r.observation_id)=(i.experiment_id,i.unit_id,i.observation_id))
  );
--> statement-breakpoint
UPDATE models m SET current_version_id=(
  SELECT v.id FROM model_versions v WHERE v.model_id=m.id AND v.artifact_kind='ultralytics' AND v.source->>'kind'<>'builtin'
  ORDER BY v.created_at DESC,v.id DESC LIMIT 1
) WHERE EXISTS (SELECT 1 FROM model_versions v WHERE v.id=m.current_version_id AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin'));
--> statement-breakpoint
ALTER TABLE "dataset_snapshots" RENAME TO "training_snapshots";
--> statement-breakpoint
ALTER TABLE "training_snapshots" RENAME CONSTRAINT "dataset_snapshots_area_check" TO "training_snapshots_area_check";
--> statement-breakpoint
ALTER TABLE "training_snapshots" RENAME CONSTRAINT "dataset_snapshots_id_model" TO "training_snapshots_id_model";
--> statement-breakpoint
ALTER TABLE "training_snapshots" ADD CONSTRAINT "training_snapshots_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "training_snapshots_model_idx" ON "training_snapshots" USING btree ("model_id");
--> statement-breakpoint
ALTER TABLE "dataset_snapshot_images" RENAME TO "training_snapshot_images";
--> statement-breakpoint
ALTER TABLE "training_snapshot_images" RENAME CONSTRAINT "dataset_snapshot_images_image_id_images_id_fk" TO "training_snapshot_images_image_id_images_id_fk";
--> statement-breakpoint
ALTER TABLE "training_snapshot_images" RENAME CONSTRAINT "dataset_snapshot_images_snapshot_id_model_id_dataset_snapshots_id_model_id_fk" TO "training_snapshot_images_snapshot_id_model_id_training_snapshots_id_model_id_fk";
--> statement-breakpoint
ALTER INDEX "dataset_snapshot_images_image_idx" RENAME TO "training_snapshot_images_image_idx";
--> statement-breakpoint
ALTER TABLE "training_snapshot_images" RENAME CONSTRAINT "dataset_snapshot_images_split_check" TO "training_snapshot_images_split_check";
--> statement-breakpoint
ALTER TABLE "training_snapshot_images" RENAME CONSTRAINT "dataset_snapshot_images_annotation_check" TO "training_snapshot_images_annotation_check";
--> statement-breakpoint
ALTER TABLE "training_snapshot_images" RENAME CONSTRAINT "dataset_snapshot_images_snapshot_id_image_id_pk" TO "training_snapshot_images_snapshot_id_image_id_pk";
--> statement-breakpoint
ALTER TABLE "training_records" RENAME COLUMN "dataset_snapshot_id" TO "snapshot_id";
--> statement-breakpoint
ALTER TABLE "training_records" RENAME COLUMN "external_dataset" TO "external_corpus";
--> statement-breakpoint
ALTER TABLE "training_jobs" DROP COLUMN "dataset_snapshot_id";
--> statement-breakpoint
ALTER TABLE "training_records" ADD COLUMN "kind" text, ADD COLUMN "train_membership_known" boolean;
--> statement-breakpoint
ALTER TABLE "model_versions" ADD COLUMN "training_attempt" integer, ALTER COLUMN "artifact" DROP NOT NULL;
--> statement-breakpoint
UPDATE model_versions SET training_attempt=source_training_attempt WHERE source_training_attempt IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "inference_outcomes" DROP COLUMN "artifact_digest";
--> statement-breakpoint
ALTER TABLE "model_versions" DROP COLUMN "artifact_digest",
  DROP COLUMN "artifact_kind",
  DROP COLUMN "source_kind",
  DROP COLUMN "source_training_run_id",
  DROP COLUMN "source_training_attempt",
  DROP COLUMN "source_dataset_snapshot_id",
  DROP COLUMN "weights_digest",
  DROP COLUMN "weights_bytes";
--> statement-breakpoint
UPDATE model_versions SET artifact=NULL, weights_key=NULL, training_record_id=NULL,
  source=jsonb_set(source,'{kind}','"retired"') WHERE source->>'kind'='builtin' OR artifact->>'kind'='traditional';
--> statement-breakpoint
UPDATE inference_outcomes SET document=(document - 'quality' - 'diagnostics') #- '{producer,runtime,adapter}';
--> statement-breakpoint
-- Existing weight bytes and outcome identities stay at their original keys and digests.
UPDATE model_versions SET artifact=jsonb_set(artifact || '{"legacyDigest":true}','{inference}',
  ((artifact->'inference') - 'mode') || jsonb_build_object('area',CASE artifact#>>'{inference,mode}' WHEN 'dish' THEN 'dish' ELSE 'image' END))
WHERE artifact IS NOT NULL;
--> statement-breakpoint
UPDATE model_versions SET source=(source-'datasetSnapshotId') || jsonb_build_object('snapshotId',source->'datasetSnapshotId') WHERE source ? 'datasetSnapshotId';
--> statement-breakpoint
INSERT INTO training_records(id,model_id,recipe,created_at,external_corpus)
SELECT 'train-' || encode(sha256(convert_to(v.id,'UTF8')),'hex'), v.model_id, v.artifact->'training', v.created_at,v.source#>'{provenance,dataset}'
FROM model_versions v WHERE v.source->>'kind'='import' AND v.training_record_id IS NULL;
--> statement-breakpoint
UPDATE model_versions SET training_record_id='train-' || encode(sha256(convert_to(id,'UTF8')),'hex')
WHERE source->>'kind'='import' AND training_record_id IS NULL;
--> statement-breakpoint
UPDATE training_records r SET snapshot_id=s.id FROM training_snapshots s
WHERE r.external_corpus->>'snapshotId'=s.id AND r.model_id=s.model_id AND r.snapshot_id IS NULL;
--> statement-breakpoint
UPDATE training_records SET kind=CASE WHEN external_corpus IS NULL THEN 'managed' ELSE 'offline' END,
  train_membership_known=snapshot_id IS NOT NULL OR coalesce(jsonb_typeof(external_corpus->'trainDigests')='array',false);
--> statement-breakpoint
ALTER TABLE "training_records" ALTER COLUMN "kind" SET NOT NULL, ALTER COLUMN "train_membership_known" SET NOT NULL;
--> statement-breakpoint
UPDATE model_versions SET source=jsonb_set(source,'{provenance}',
  ((source->'provenance') - 'dataset' - 'evaluation') || jsonb_build_object('corpus',source#>'{provenance,dataset}'))
  || CASE WHEN source#>'{provenance,evaluation}' IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('historicalEvaluation',source#>'{provenance,evaluation}') END
WHERE source->>'kind'='import';
--> statement-breakpoint
-- A pending reservation can rederive its executable digest from its uploaded weight bytes.
UPDATE model_uploads SET bundle=jsonb_set(jsonb_set(bundle,'{provenance}',
  ((bundle->'provenance') - 'dataset' - 'evaluation') || jsonb_build_object('corpus',bundle#>'{provenance,dataset}')),
  '{inference}',((bundle->'inference') - 'mode' - 'iou') || jsonb_build_object('area',CASE bundle#>>'{inference,mode}' WHEN 'dish' THEN 'dish' ELSE 'image' END)),
  artifact_digest=CASE WHEN version_id IS NULL THEN NULL ELSE artifact_digest END;
--> statement-breakpoint
ALTER TABLE "worker_sessions" RENAME COLUMN "runtimes" TO "runtime";
--> statement-breakpoint
UPDATE worker_sessions SET runtime=coalesce((SELECT r FROM jsonb_array_elements(runtime) r WHERE r->>'adapter'='ultralytics' LIMIT 1),runtime->0) - 'adapter';
--> statement-breakpoint
ALTER TABLE "training_epochs" ADD COLUMN "record_kind" text GENERATED ALWAYS AS (CASE WHEN attempt IS NULL THEN 'offline' ELSE 'managed' END) STORED;
--> statement-breakpoint
CREATE TABLE "training_record_train_images" (
	"record_id" text NOT NULL,
	"model_id" text NOT NULL,
	"image_id" text NOT NULL,
	CONSTRAINT "training_record_train_images_record_id_image_id_pk" PRIMARY KEY("record_id","image_id")
);
--> statement-breakpoint
INSERT INTO training_record_train_images(record_id,model_id,image_id)
SELECT DISTINCT r.id,r.model_id,i.digest FROM training_records r
CROSS JOIN LATERAL jsonb_array_elements_text(r.external_corpus->'trainDigests') i(digest)
UNION
SELECT v.training_record_id,v.model_id,i.digest FROM model_versions v
CROSS JOIN LATERAL jsonb_array_elements_text(v.source#>'{provenance,corpus,trainDigests}') i(digest)
WHERE v.source->>'kind'='import';
--> statement-breakpoint
UPDATE model_samples s SET split='train' WHERE s.split='val' AND EXISTS (
  SELECT FROM training_record_train_images t WHERE (t.model_id,t.image_id)=(s.model_id,s.image_id)
);
--> statement-breakpoint
UPDATE training_records r SET train_membership_known=true WHERE NOT r.train_membership_known AND EXISTS (
  SELECT FROM model_versions v WHERE v.training_record_id=r.id
    AND jsonb_typeof(v.source#>'{provenance,corpus,trainDigests}')='array'
);
--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_id_kind" UNIQUE("id","kind");
--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_kind_check" CHECK (case "training_records"."kind" when 'managed' then "training_records"."snapshot_id" is not null and "training_records"."external_corpus" is null and "training_records"."train_membership_known" when 'offline' then "training_records"."external_corpus" is not null else false end);
--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_delivery_check" CHECK (("model_versions"."artifact" is null) = ("model_versions"."weights_key" is null) and ("model_versions"."artifact" is null) = ("model_versions"."training_record_id" is null));
--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_source_check" CHECK (case "model_versions"."source"->>'kind'
      when 'retired' then "model_versions"."artifact" is null and "model_versions"."training_attempt" is null
      when 'import' then "model_versions"."artifact" is not null and "model_versions"."training_attempt" is null
      when 'training_run' then coalesce("model_versions"."artifact" is not null and "model_versions"."training_attempt" is not null and "model_versions"."training_attempt" > 0 and "model_versions"."training_record_id" = "model_versions"."source"->>'trainingRunId' and "model_versions"."training_attempt" = ("model_versions"."source"->>'trainingAttempt')::int, false)
      else false end);
--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_artifact_check" CHECK ("model_versions"."artifact" is null or coalesce("model_versions"."artifact"->>'kind' = 'ultralytics' and "model_versions"."artifact"->>'digest' ~ '^[0-9a-f]{64}$' and "model_versions"."artifact"->'weights'->>'digest' ~ '^[0-9a-f]{64}$' and ("model_versions"."artifact"->'weights'->>'bytes')::bigint > 0, false));
--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_selected_epoch_check" CHECK ("model_versions"."selected_epoch" is null or ("model_versions"."artifact" is not null and "model_versions"."selected_epoch" between 1 and coalesce(("model_versions"."artifact"->'training'->'parameters'->>'epochs')::integer,0)));
--> statement-breakpoint
-- 0001 introduced attempt history after epoch reporting was already deployed.
-- Preserve measured epochs even when the old database never recorded their worker or times.
ALTER TABLE "training_attempts" DROP CONSTRAINT "training_attempts_outcome_check",
  ALTER COLUMN "worker_id" DROP NOT NULL, ALTER COLUMN "started_at" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "training_attempts" ADD CONSTRAINT "training_attempts_outcome_check" CHECK (
      ("training_attempts"."outcome" is not distinct from 'unrecorded' and "training_attempts"."worker_id" is null and "training_attempts"."started_at" is null and "training_attempts"."finished_at" is null and "training_attempts"."error" is null)
      or ("training_attempts"."worker_id" is not null and "training_attempts"."started_at" is not null and (("training_attempts"."finished_at" is null and "training_attempts"."outcome" is null and "training_attempts"."error" is null)
      or ("training_attempts"."finished_at" is not null and "training_attempts"."outcome" is not null and
        case "training_attempts"."outcome"
          when 'failed' then "training_attempts"."error" is not null and length("training_attempts"."error") between 1 and 2000
          when 'succeeded' then "training_attempts"."error" is null
          when 'paused' then "training_attempts"."error" is null
          when 'cancelled' then "training_attempts"."error" is null
          when 'expired' then "training_attempts"."error" is null
          else false
        end)))
    );
--> statement-breakpoint
DROP INDEX "training_attempts_active_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX "training_attempts_active_idx" ON "training_attempts" ("run_id") WHERE finished_at IS NULL AND outcome IS NULL;
--> statement-breakpoint
INSERT INTO training_attempts(run_id,attempt,outcome)
SELECT DISTINCT run_id,attempt,'unrecorded' FROM training_epochs WHERE attempt IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_attempt_fk" FOREIGN KEY ("run_id","attempt") REFERENCES "public"."training_attempts"("run_id","attempt") MATCH SIMPLE ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_record_kind_fk" FOREIGN KEY ("run_id","record_kind") REFERENCES "public"."training_records"("id","kind") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_training_output" UNIQUE("id","training_record_id","training_attempt");
--> statement-breakpoint
ALTER TABLE "training_jobs" ADD CONSTRAINT "training_jobs_published_version_fk" FOREIGN KEY ("model_version_id","id","attempt") REFERENCES "public"."model_versions"("id","training_record_id","training_attempt") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_id_model_kind" UNIQUE("id","model_id","kind");
--> statement-breakpoint
ALTER TABLE "training_jobs" ADD COLUMN "record_kind" text GENERATED ALWAYS AS ('managed') STORED;
--> statement-breakpoint
ALTER TABLE "training_jobs" ADD CONSTRAINT "training_jobs_record_fk" FOREIGN KEY ("id","model_id","record_kind") REFERENCES "public"."training_records"("id","model_id","kind") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "training_record_train_images" ADD CONSTRAINT "training_record_train_images_record_fk" FOREIGN KEY ("record_id","model_id") REFERENCES "public"."training_records"("id","model_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inference_outcomes" ADD CONSTRAINT "inference_outcomes_model_version_id_model_versions_id_fk" FOREIGN KEY ("model_version_id") REFERENCES "public"."model_versions"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "training_record_train_images_model_image_idx" ON "training_record_train_images" USING btree ("model_id","image_id");
--> statement-breakpoint
CREATE FUNCTION require_current_runnable_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.current_version_id IS NOT NULL AND EXISTS (SELECT FROM model_versions WHERE id=NEW.current_version_id AND artifact IS NULL) THEN
    RAISE EXCEPTION 'A retired model version cannot be current' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER models_runnable_current BEFORE INSERT OR UPDATE OF current_version_id ON models
FOR EACH ROW EXECUTE FUNCTION require_current_runnable_version();
--> statement-breakpoint
-- 5. Scoped API keys and unified /api/mcp OAuth grants.
WITH legacy AS (
  SELECT id, permissions::jsonb AS grants FROM api_keys WHERE permissions IS NOT NULL
), upgraded AS (
  SELECT id, (grants - 'transfer') || jsonb_build_object('models', (
    SELECT coalesce(jsonb_agg(DISTINCT action), '[]'::jsonb)
    FROM jsonb_array_elements(
      coalesce(grants->'models', '[]') || coalesce(grants->'transfer', '[]') ||
      CASE WHEN grants->'experiments' @> '["access"]' THEN '["access"]'::jsonb ELSE '[]'::jsonb END
    ) AS actions(action)
  )) AS grants
  FROM legacy WHERE grants ? 'transfer' OR grants->'experiments' @> '["access"]'
)
UPDATE api_keys SET permissions = upgraded.grants::text FROM upgraded WHERE api_keys.id = upgraded.id;
--> statement-breakpoint
INSERT INTO oauth_resources (id, identifier, name)
SELECT gen_random_uuid()::text, canonical, 'SeedBuddy MCP'
FROM (SELECT DISTINCT regexp_replace(identifier, '/api/(experiments|annotation)/mcp$', '/api/mcp') AS canonical
      FROM oauth_resources WHERE identifier ~ '/api/(experiments|annotation)/mcp$') old
ON CONFLICT (identifier) DO NOTHING;
--> statement-breakpoint
WITH capabilities AS (
  SELECT client_id, array_agg(DISTINCT capability) AS scopes
  FROM oauth_client_resources
  CROSS JOIN LATERAL unnest(CASE WHEN resource_id ~ '/api/experiments/mcp$'
    THEN ARRAY['experiments','models'] ELSE ARRAY['annotation'] END) capability
  WHERE resource_id ~ '/api/(experiments|annotation)/mcp$'
  GROUP BY client_id
)
UPDATE oauth_clients c SET scopes = ARRAY(SELECT DISTINCT unnest(coalesce(c.scopes, ARRAY['openid','profile','email','offline_access']) || capabilities.scopes))
FROM capabilities WHERE c.client_id = capabilities.client_id;
--> statement-breakpoint
INSERT INTO oauth_client_resources (id, client_id, resource_id, created_at)
SELECT gen_random_uuid()::text, client_id, canonical, now() FROM (
  SELECT DISTINCT client_id, regexp_replace(resource_id, '/api/(experiments|annotation)/mcp$', '/api/mcp') AS canonical
  FROM oauth_client_resources WHERE resource_id ~ '/api/(experiments|annotation)/mcp$'
) old ON CONFLICT (client_id, resource_id) DO NOTHING;
--> statement-breakpoint
DO $migration$
DECLARE grant_table text;
BEGIN
  FOREACH grant_table IN ARRAY ARRAY['oauth_consents','oauth_access_tokens','oauth_refresh_tokens']
  LOOP
    EXECUTE format($sql$
      UPDATE %I SET
        scopes = ARRAY(SELECT DISTINCT unnest(scopes ||
          CASE WHEN EXISTS (SELECT FROM unnest(resources) r WHERE r ~ '/api/experiments/mcp$') THEN ARRAY['experiments','models'] ELSE ARRAY[]::text[] END ||
          CASE WHEN EXISTS (SELECT FROM unnest(resources) r WHERE r ~ '/api/annotation/mcp$') THEN ARRAY['annotation'] ELSE ARRAY[]::text[] END)),
        resources = ARRAY(SELECT DISTINCT regexp_replace(r, '/api/(experiments|annotation)/mcp$', '/api/mcp') FROM unnest(resources) r)
      WHERE EXISTS (SELECT FROM unnest(resources) r WHERE r ~ '/api/(experiments|annotation)/mcp$')
    $sql$,grant_table);
  END LOOP;
END $migration$;
