ALTER TABLE inference_outcomes DROP CONSTRAINT inference_outcomes_model_version_id_artifact_digest_model_versions_id_artifact_digest_fk;
--> statement-breakpoint
ALTER TABLE training_jobs DROP CONSTRAINT training_jobs_record_fk,
  DROP CONSTRAINT training_jobs_published_version_fk;
--> statement-breakpoint
ALTER TABLE model_versions DROP CONSTRAINT model_versions_source_artifact_check,
  DROP CONSTRAINT model_versions_digest_check,
  DROP CONSTRAINT model_versions_managed_record_check,
  DROP CONSTRAINT model_versions_selected_epoch_check,
  DROP CONSTRAINT model_versions_id_digest,
  DROP CONSTRAINT model_versions_publication_identity;
--> statement-breakpoint
ALTER TABLE training_records DROP CONSTRAINT training_records_job_input,
  DROP CONSTRAINT training_records_dataset_check;
--> statement-breakpoint
-- Close retired work without cascading away its attempt history.
UPDATE inference_attempts a SET status='failed', finished_at=now(),
  failure='{"code":"interrupted","message":"Model version retired"}'
FROM model_versions v WHERE v.id=a.model_version_id AND a.status='running' AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin');
--> statement-breakpoint
UPDATE inference_tasks t SET status='failed', finished_at=now(), error='Model version retired'
FROM model_versions v WHERE v.id=t.model_version_id AND t.status IN ('queued','running') AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin');
--> statement-breakpoint
UPDATE models m SET current_version_id=(
  SELECT v.id FROM model_versions v WHERE v.model_id=m.id AND v.artifact_kind='ultralytics' AND v.source->>'kind'<>'builtin'
  ORDER BY v.created_at DESC,v.id DESC LIMIT 1
) WHERE EXISTS (SELECT 1 FROM model_versions v WHERE v.id=m.current_version_id AND (v.artifact_kind='traditional' OR v.source->>'kind'='builtin'));
--> statement-breakpoint
ALTER TABLE dataset_snapshots RENAME TO training_snapshots;
--> statement-breakpoint
ALTER TABLE training_snapshots RENAME CONSTRAINT dataset_snapshots_model_id_models_id_fk TO training_snapshots_model_id_models_id_fk;
--> statement-breakpoint
ALTER INDEX dataset_snapshots_model_idx RENAME TO training_snapshots_model_idx;
--> statement-breakpoint
ALTER TABLE training_snapshots RENAME CONSTRAINT dataset_snapshots_area_check TO training_snapshots_area_check;
--> statement-breakpoint
ALTER TABLE training_snapshots RENAME CONSTRAINT dataset_snapshots_id_model TO training_snapshots_id_model;
--> statement-breakpoint
ALTER TABLE dataset_snapshot_images RENAME TO training_snapshot_images;
--> statement-breakpoint
ALTER TABLE training_snapshot_images RENAME CONSTRAINT dataset_snapshot_images_image_id_images_id_fk TO training_snapshot_images_image_id_images_id_fk;
--> statement-breakpoint
ALTER TABLE training_snapshot_images RENAME CONSTRAINT dataset_snapshot_images_snapshot_id_model_id_dataset_snapshots_id_model_id_fk TO training_snapshot_images_snapshot_id_model_id_training_snapshots_id_model_id_fk;
--> statement-breakpoint
ALTER INDEX dataset_snapshot_images_image_idx RENAME TO training_snapshot_images_image_idx;
--> statement-breakpoint
ALTER TABLE training_snapshot_images RENAME CONSTRAINT dataset_snapshot_images_split_check TO training_snapshot_images_split_check;
--> statement-breakpoint
ALTER TABLE training_snapshot_images RENAME CONSTRAINT dataset_snapshot_images_annotation_check TO training_snapshot_images_annotation_check;
--> statement-breakpoint
ALTER TABLE training_snapshot_images RENAME CONSTRAINT dataset_snapshot_images_snapshot_id_image_id_pk TO training_snapshot_images_snapshot_id_image_id_pk;
--> statement-breakpoint
ALTER TABLE training_records RENAME COLUMN dataset_snapshot_id TO snapshot_id;
--> statement-breakpoint
ALTER TABLE training_records RENAME COLUMN external_dataset TO external_corpus;
--> statement-breakpoint
ALTER TABLE training_jobs DROP COLUMN dataset_snapshot_id;
--> statement-breakpoint
ALTER TABLE training_records ADD COLUMN kind text, ADD COLUMN train_membership_known boolean;
--> statement-breakpoint
ALTER TABLE model_versions ADD COLUMN training_attempt integer, ALTER COLUMN artifact DROP NOT NULL;
--> statement-breakpoint
UPDATE model_versions SET training_attempt=source_training_attempt WHERE source_training_attempt IS NOT NULL;
--> statement-breakpoint
ALTER TABLE inference_outcomes DROP COLUMN artifact_digest;
--> statement-breakpoint
ALTER TABLE model_versions DROP COLUMN artifact_digest,
  DROP COLUMN artifact_kind,
  DROP COLUMN source_kind,
  DROP COLUMN source_training_run_id,
  DROP COLUMN source_training_attempt,
  DROP COLUMN source_dataset_snapshot_id,
  DROP COLUMN weights_digest,
  DROP COLUMN weights_bytes;
--> statement-breakpoint
UPDATE model_versions SET artifact=NULL, weights_key=NULL, training_record_id=NULL,
  source=jsonb_set(source,'{kind}','"retired"') WHERE source->>'kind'='builtin' OR artifact->>'kind'='traditional';
--> statement-breakpoint
UPDATE inference_outcomes SET document=(document - 'quality' - 'diagnostics') #- '{producer,runtime,adapter}';
--> statement-breakpoint
UPDATE annotation_runs SET definition=jsonb_set(definition,'{config}',((definition->'config') - 'rules') || jsonb_build_object('instructions',definition#>'{config,rules}')) WHERE (definition->'config') ? 'rules';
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
ALTER TABLE training_records ALTER COLUMN kind SET NOT NULL, ALTER COLUMN train_membership_known SET NOT NULL;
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
ALTER TABLE worker_sessions RENAME COLUMN runtimes TO runtime;
--> statement-breakpoint
UPDATE worker_sessions SET runtime=coalesce((SELECT r FROM jsonb_array_elements(runtime) r WHERE r->>'adapter'='ultralytics' LIMIT 1),runtime->0) - 'adapter';
--> statement-breakpoint
ALTER TABLE training_epochs ADD COLUMN record_kind text GENERATED ALWAYS AS (CASE WHEN attempt IS NULL THEN 'offline' ELSE 'managed' END) STORED;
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
UPDATE training_records r SET train_membership_known=true WHERE NOT r.train_membership_known AND EXISTS (
  SELECT FROM model_versions v WHERE v.training_record_id=r.id
    AND jsonb_typeof(v.source#>'{provenance,corpus,trainDigests}')='array'
);
--> statement-breakpoint
ALTER TABLE training_records ADD CONSTRAINT training_records_id_kind UNIQUE (id,kind);
--> statement-breakpoint
ALTER TABLE training_records ADD CONSTRAINT training_records_kind_check CHECK (case "training_records"."kind" when 'managed' then "training_records"."snapshot_id" is not null and "training_records"."external_corpus" is null and "training_records"."train_membership_known" when 'offline' then "training_records"."external_corpus" is not null else false end);
--> statement-breakpoint
ALTER TABLE model_versions ADD CONSTRAINT model_versions_delivery_check CHECK (("model_versions"."artifact" is null) = ("model_versions"."weights_key" is null) and ("model_versions"."artifact" is null) = ("model_versions"."training_record_id" is null));
--> statement-breakpoint
ALTER TABLE model_versions ADD CONSTRAINT model_versions_source_check CHECK (case "model_versions"."source"->>'kind'
      when 'retired' then "model_versions"."artifact" is null and "model_versions"."training_attempt" is null
      when 'import' then "model_versions"."artifact" is not null and "model_versions"."training_attempt" is null
      when 'training_run' then "model_versions"."artifact" is not null and "model_versions"."training_attempt" is not null and "model_versions"."training_attempt" > 0 and "model_versions"."training_record_id" = "model_versions"."source"->>'trainingRunId' and "model_versions"."training_attempt" = ("model_versions"."source"->>'trainingAttempt')::int
      else false end);
--> statement-breakpoint
ALTER TABLE model_versions ADD CONSTRAINT model_versions_artifact_check CHECK ("model_versions"."artifact" is null or coalesce("model_versions"."artifact"->>'kind' = 'ultralytics' and "model_versions"."artifact"->>'digest' ~ '^[0-9a-f]{64}$' and "model_versions"."artifact"->'weights'->>'digest' ~ '^[0-9a-f]{64}$' and ("model_versions"."artifact"->'weights'->>'bytes')::bigint > 0, false));
--> statement-breakpoint
ALTER TABLE model_versions ADD CONSTRAINT model_versions_selected_epoch_check CHECK ("model_versions"."selected_epoch" is null or ("model_versions"."artifact" is not null and "model_versions"."selected_epoch" between 1 and coalesce(("model_versions"."artifact"->'training'->'parameters'->>'epochs')::integer,0)));
--> statement-breakpoint
-- 0001 introduced attempt history after epoch reporting was already deployed.
-- Preserve measured epochs even when the old database never recorded their worker or times.
ALTER TABLE training_attempts DROP CONSTRAINT training_attempts_outcome_check,
  ALTER COLUMN worker_id DROP NOT NULL, ALTER COLUMN started_at DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE training_attempts ADD CONSTRAINT training_attempts_outcome_check CHECK (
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
DROP INDEX training_attempts_active_idx;
--> statement-breakpoint
CREATE UNIQUE INDEX training_attempts_active_idx ON training_attempts(run_id) WHERE finished_at IS NULL AND outcome IS NULL;
--> statement-breakpoint
INSERT INTO training_attempts(run_id,attempt,outcome)
SELECT DISTINCT run_id,attempt,'unrecorded' FROM training_epochs WHERE attempt IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_attempt_fk" FOREIGN KEY ("run_id","attempt") REFERENCES "public"."training_attempts"("run_id","attempt") MATCH SIMPLE ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "training_epochs" ADD CONSTRAINT "training_epochs_record_kind_fk" FOREIGN KEY ("run_id","record_kind") REFERENCES "public"."training_records"("id","kind") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE model_versions ADD CONSTRAINT model_versions_training_output UNIQUE (id,training_record_id,training_attempt);
--> statement-breakpoint
ALTER TABLE "training_jobs" ADD CONSTRAINT "training_jobs_published_version_fk" FOREIGN KEY ("model_version_id","id","attempt") REFERENCES "public"."model_versions"("id","training_record_id","training_attempt") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "training_jobs" ADD CONSTRAINT "training_jobs_record_fk" FOREIGN KEY ("id","model_id") REFERENCES "public"."training_records"("id","model_id") ON DELETE no action ON UPDATE no action;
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
