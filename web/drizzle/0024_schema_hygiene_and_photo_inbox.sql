CREATE TABLE "photo_inbox" (
	"owner_id" text NOT NULL,
	"image_id" text NOT NULL,
	"filename" text NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	CONSTRAINT "photo_inbox_owner_id_image_id_pk" PRIMARY KEY("owner_id","image_id")
);
--> statement-breakpoint
ALTER TABLE "images" ADD COLUMN "unclear" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE images SET unclear = true FROM unclear_images u WHERE images.id = u.image_id;
--> statement-breakpoint
-- Memberships had no timestamp. Keep the earliest batch's filename per owner and image.
INSERT INTO photo_inbox (owner_id, image_id, filename, added_at)
SELECT DISTINCT ON (b.owner_id, p.image_id) b.owner_id, p.image_id, p.filename, b.created_at
FROM photo_batch_photos p JOIN photo_batches b ON b.id = p.batch_id
ORDER BY b.owner_id, p.image_id, b.created_at, b.id;
--> statement-breakpoint
DROP TABLE "photo_batch_photos";
--> statement-breakpoint
DROP TABLE "photo_batches";
--> statement-breakpoint
DROP TABLE "unclear_images";
--> statement-breakpoint
ALTER TABLE "annotation_revisions" DROP CONSTRAINT "revision_source";
--> statement-breakpoint
ALTER TABLE "annotation_runs" DROP CONSTRAINT "annotation_runs_result_check";
--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" DROP CONSTRAINT "changeset_image_scan_status";
--> statement-breakpoint
ALTER TABLE "model_samples" DROP CONSTRAINT "model_samples_split_check";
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
  definition = definition || jsonb_build_object(
    'baseRevisionId', definition->'baseRevisionId',
    'inputUncertainIds', coalesce(nullif(definition->'inputUncertainIds','null'::jsonb),'[]'::jsonb)
  ),
  changeset_id = coalesce(
    (SELECT id FROM annotation_changesets WHERE id::text = lower(r.result->>'changesetId')),
    (SELECT id FROM annotation_changesets WHERE r.status = 'succeeded' AND id::text = lower(r.id)),
    (SELECT id FROM annotation_changesets WHERE r.status = 'succeeded' AND id = md5('legacy-annotation-run:' || r.id)::uuid)
  );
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
CREATE FUNCTION pg_temp.annotation_run_uuid(value text) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN value::uuid ELSE md5('annotation-run:' || value)::uuid END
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
-- Honor prior training use, then assign only unassigned members, ensuring both
-- sides exist when there are enough eligible images. Explicit splits stay fixed.
UPDATE model_samples s SET split = 'train'
WHERE split IS NULL AND EXISTS (
  SELECT 1 FROM dataset_snapshot_images h WHERE h.model_id = s.model_id AND h.image_id = s.image_id AND h.split = 'train'
);
--> statement-breakpoint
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
ALTER TABLE "photo_inbox" ADD CONSTRAINT "photo_inbox_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "photo_inbox" ADD CONSTRAINT "photo_inbox_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "photo_inbox_image_idx" ON "photo_inbox" USING btree ("image_id");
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
ALTER TABLE "models" DROP COLUMN "task";
--> statement-breakpoint
ALTER TABLE "training_jobs" DROP COLUMN "legacy_trial_config";
--> statement-breakpoint
ALTER TABLE annotation_revisions DISABLE TRIGGER immutable_annotation_revision;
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
ALTER TABLE "model_samples" ADD CONSTRAINT "model_samples_split_check" CHECK ("model_samples"."split" in ('train', 'val'));
