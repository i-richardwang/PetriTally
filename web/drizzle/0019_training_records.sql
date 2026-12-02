ALTER TABLE "training_runs" RENAME TO "training_jobs";--> statement-breakpoint
ALTER TABLE "training_jobs" RENAME CONSTRAINT "training_runs_pkey" TO "training_jobs_pkey";--> statement-breakpoint
ALTER TABLE "model_versions" RENAME CONSTRAINT "model_versions_source_training_run_id_training_runs_id_fk" TO "model_versions_source_training_run_id_training_jobs_id_fk";--> statement-breakpoint
ALTER TABLE "training_attempts" RENAME CONSTRAINT "training_attempts_run_id_training_runs_id_fk" TO "training_attempts_run_id_training_jobs_id_fk";--> statement-breakpoint
ALTER TABLE "training_jobs" DROP CONSTRAINT "training_runs_model_id_models_id_fk";--> statement-breakpoint
ALTER TABLE "training_jobs" RENAME CONSTRAINT "training_runs_sender_id_users_id_fk" TO "training_jobs_sender_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "training_jobs" DROP CONSTRAINT "training_runs_dataset_snapshot_id_model_id_dataset_snapshots_id_model_id_fk";--> statement-breakpoint
ALTER TABLE "training_jobs" DROP CONSTRAINT "training_runs_model_version_id_model_id_model_versions_id_model_id_fk";--> statement-breakpoint
ALTER TABLE "training_jobs" RENAME CONSTRAINT "training_runs_model_version_id_id_attempt_dataset_snapshot_id_model_id_model_versions_id_source_training_run_id_source_training_attempt_source_dataset_snapshot_id_model_id_fk" TO "training_jobs_published_version_fk";--> statement-breakpoint
ALTER TABLE "training_jobs" RENAME CONSTRAINT "training_runs_attempt_check" TO "training_jobs_attempt_check";--> statement-breakpoint
ALTER TABLE "training_jobs" RENAME CONSTRAINT "training_runs_state_check" TO "training_jobs_state_check";--> statement-breakpoint
ALTER INDEX "training_runs_one_active_per_model" RENAME TO "training_jobs_one_active_per_model";--> statement-breakpoint
DROP INDEX "training_runs_model_idx";--> statement-breakpoint
DROP INDEX "training_runs_claimable_idx";--> statement-breakpoint
CREATE TABLE "training_records" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"recipe" jsonb NOT NULL,
	"dataset_snapshot_id" text,
	"external_dataset" jsonb,
	CONSTRAINT "training_records_id_model" UNIQUE("id","model_id"),
	CONSTRAINT "training_records_job_input" UNIQUE("id","model_id","dataset_snapshot_id"),
	CONSTRAINT "training_records_dataset_check" CHECK ("training_records"."dataset_snapshot_id" is not null or "training_records"."external_dataset" is not null)
);
--> statement-breakpoint
ALTER TABLE "training_epochs" DROP CONSTRAINT "training_epochs_order_check";--> statement-breakpoint
ALTER TABLE "training_epochs" DROP CONSTRAINT "training_epochs_run_id_training_runs_id_fk";
--> statement-breakpoint
ALTER TABLE "training_epochs" DROP CONSTRAINT "training_epochs_run_id_attempt_epoch_pk";--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "attempt" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_stream_epoch" UNIQUE NULLS NOT DISTINCT ("run_id", "attempt", "epoch");--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "train_box_loss" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "train_classification_loss" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "train_regression_loss" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "val_box_loss" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "val_classification_loss" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "val_regression_loss" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "precision" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "recall" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "map50" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "map50_95" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "fitness" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "training_epochs" ALTER COLUMN "learning_rate" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "model_versions" ADD COLUMN "training_record_id" text;--> statement-breakpoint
ALTER TABLE "model_versions" ADD COLUMN "selected_epoch" integer;--> statement-breakpoint
INSERT INTO training_records (id, model_id, created_at, recipe, dataset_snapshot_id)
SELECT id, model_id, created_at, recipe, dataset_snapshot_id FROM training_jobs;
--> statement-breakpoint
UPDATE model_versions SET training_record_id = source_training_run_id
WHERE source_training_run_id IS NOT NULL;
--> statement-breakpoint
UPDATE model_versions
SET selected_epoch = (source->'provenance'->>'selectedEpoch')::integer
WHERE source_kind = 'import' AND artifact_kind = 'ultralytics'
  AND (source->'provenance'->>'selectedEpoch')::numeric
    BETWEEN 1 AND (artifact->'training'->'parameters'->>'epochs')::integer;
--> statement-breakpoint
UPDATE model_versions v
SET selected_epoch = (u.bundle->'provenance'->>'selectedEpoch')::integer
FROM model_uploads u
WHERE u.version_id = v.id AND v.training_record_id IS NOT NULL
  AND (u.bundle->'provenance'->>'selectedEpoch')::numeric
    BETWEEN 1 AND (u.bundle->'training'->'parameters'->>'epochs')::integer;
--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_snapshot_fk" FOREIGN KEY ("dataset_snapshot_id","model_id") REFERENCES "public"."dataset_snapshots"("id","model_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "training_records_model_idx" ON "training_records" USING btree ("model_id","created_at");--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_training_record_fk" FOREIGN KEY ("training_record_id","model_id") REFERENCES "public"."training_records"("id","model_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_run_id_training_records_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."training_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_jobs" ADD CONSTRAINT "training_jobs_record_fk" FOREIGN KEY ("id","model_id","dataset_snapshot_id") REFERENCES "public"."training_records"("id","model_id","dataset_snapshot_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_versions_record_idx" ON "model_versions" USING btree ("training_record_id");--> statement-breakpoint
ALTER TABLE "training_jobs" DROP COLUMN "recipe", DROP COLUMN "created_at";--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_managed_record_check" CHECK ("source_training_run_id" is null or "training_record_id" is not distinct from "source_training_run_id");--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_selected_epoch_check" CHECK ("model_versions"."selected_epoch" is null or ("model_versions"."artifact_kind" = 'ultralytics' and "model_versions"."selected_epoch" between 1 and coalesce(("model_versions"."artifact"->'training'->'parameters'->>'epochs')::integer, 0)));--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_measured_check" CHECK (num_nonnulls(
    train_box_loss, train_classification_loss, train_regression_loss,
    val_box_loss, val_classification_loss, val_regression_loss,
    precision, recall, map50, map50_95, fitness, learning_rate
) > 0);--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_order_check" CHECK ("training_epochs"."attempt" >= 1 and "training_epochs"."epoch" >= 1);
