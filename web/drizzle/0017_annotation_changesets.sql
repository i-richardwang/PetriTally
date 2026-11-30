CREATE TABLE "annotation_changesets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"title" text NOT NULL,
	"actor" text NOT NULL,
	"instructions_hash" text NOT NULL,
	"frozen" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "annotation_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor" text NOT NULL,
	"model_id" text NOT NULL,
	"dataset_id" uuid,
	"split" text,
	"allowed" jsonb NOT NULL,
	"instructions_hash" text NOT NULL,
	"max_ops" integer NOT NULL,
	"remaining" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "grant_cap" CHECK ("annotation_grants"."remaining" between 0 and "annotation_grants"."max_ops" and "annotation_grants"."max_ops" between 1 and 10000),
	CONSTRAINT "grant_split" CHECK ("annotation_grants"."split" is null or ("annotation_grants"."dataset_id" is not null and "annotation_grants"."split" in ('train','val')))
);
--> statement-breakpoint
CREATE TABLE "annotation_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"sequence" serial NOT NULL,
	"parent_revision_id" uuid,
	"image_id" text NOT NULL,
	"model_id" text NOT NULL,
	"actor" text NOT NULL,
	"source" text NOT NULL,
	"changeset_id" uuid,
	"op_id" uuid,
	"grant_id" uuid,
	"before_complete" boolean NOT NULL,
	"complete" boolean NOT NULL,
	"ops" jsonb NOT NULL,
	"delta" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "revision_one_child" UNIQUE("parent_revision_id"),
	CONSTRAINT "revision_subject" UNIQUE("id","image_id","model_id"),
	CONSTRAINT "revision_source" CHECK ("annotation_revisions"."source" in ('grant','human','import','legacy','revert') and (("annotation_revisions"."source"='grant')=("annotation_revisions"."grant_id" is not null)) and ("annotation_revisions"."grant_id" is null or "annotation_revisions"."op_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "annotation_changeset_images" (
	"changeset_id" uuid NOT NULL,
	"image_id" text NOT NULL,
	"base_revision_id" uuid,
	"full_scan" boolean DEFAULT false NOT NULL,
	CONSTRAINT "annotation_changeset_images_changeset_id_image_id_pk" PRIMARY KEY("changeset_id","image_id")
);
--> statement-breakpoint
CREATE TABLE "annotation_changeset_ops" (
	"id" uuid PRIMARY KEY NOT NULL,
	"position" serial NOT NULL,
	"changeset_id" uuid NOT NULL,
	"image_id" text NOT NULL,
	"op" jsonb NOT NULL,
	"delta" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"conflict" text,
	CONSTRAINT "changeset_op_status" CHECK ("annotation_changeset_ops"."status" in ('pending','applied','rejected','reverted'))
);
--> statement-breakpoint
ALTER TABLE "annotations" ADD COLUMN "revision_id" uuid;--> statement-breakpoint
ALTER TABLE "annotations" ADD COLUMN "complete" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "annotations" ADD COLUMN "ai_applied" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "training_runs" ADD COLUMN "overlay" jsonb;--> statement-breakpoint
ALTER TABLE "annotation_changesets" ADD CONSTRAINT "annotation_changesets_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_grants" ADD CONSTRAINT "annotation_grants_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_grants" ADD CONSTRAINT "annotation_grants_dataset_id_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "annotation_revisions_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "annotation_revisions_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "annotation_revisions_changeset_id_annotation_changesets_id_fk" FOREIGN KEY ("changeset_id") REFERENCES "public"."annotation_changesets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "annotation_revisions_op_id_annotation_changeset_ops_id_fk" FOREIGN KEY ("op_id") REFERENCES "public"."annotation_changeset_ops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "annotation_revisions_grant_id_annotation_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."annotation_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "revision_parent_subject_fk" FOREIGN KEY ("parent_revision_id","image_id","model_id") REFERENCES "public"."annotation_revisions"("id","image_id","model_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" ADD CONSTRAINT "annotation_changeset_images_changeset_id_annotation_changesets_id_fk" FOREIGN KEY ("changeset_id") REFERENCES "public"."annotation_changesets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" ADD CONSTRAINT "annotation_changeset_images_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_changeset_images" ADD CONSTRAINT "annotation_changeset_images_base_revision_id_annotation_revisions_id_fk" FOREIGN KEY ("base_revision_id") REFERENCES "public"."annotation_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_changeset_ops" ADD CONSTRAINT "annotation_changeset_ops_changeset_id_image_id_annotation_changeset_images_changeset_id_image_id_fk" FOREIGN KEY ("changeset_id","image_id") REFERENCES "public"."annotation_changeset_images"("changeset_id","image_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "revision_history" ON "annotation_revisions" USING btree ("image_id","model_id","sequence");--> statement-breakpoint
CREATE INDEX "changeset_ops_image" ON "annotation_changeset_ops" USING btree ("image_id","status");--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotation_head_subject_fk" FOREIGN KEY ("revision_id","image_id","model_id") REFERENCES "public"."annotation_revisions"("id","image_id","model_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO annotation_revisions (id,image_id,model_id,actor,source,before_complete,complete,ops,delta,created_at)
SELECT gen_random_uuid(),image_id,model_id,'legacy','legacy',false,true,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('type','add','box',box)) FROM jsonb_array_elements(document->'instances') box),'[]'),
  jsonb_build_object('before','[]'::jsonb,'after',document->'instances'),updated_at FROM annotations;
--> statement-breakpoint
UPDATE annotations a SET revision_id=r.id FROM annotation_revisions r WHERE a.model_id=r.model_id AND a.image_id=r.image_id;
--> statement-breakpoint
ALTER TABLE annotations ALTER COLUMN revision_id SET NOT NULL;
--> statement-breakpoint
CREATE FUNCTION forbid_revision_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Annotation revisions are immutable'; END $$;
--> statement-breakpoint
CREATE TRIGGER immutable_annotation_revision BEFORE UPDATE OR DELETE ON annotation_revisions FOR EACH ROW EXECUTE FUNCTION forbid_revision_edit();
--> statement-breakpoint
CREATE FUNCTION revoke_stale_annotation_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE annotation_grants SET active = false WHERE model_id = NEW.id AND active;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER revoke_changed_annotation_instructions AFTER UPDATE OF annotation ON models
FOR EACH ROW WHEN ((OLD.annotation->'instructions') IS DISTINCT FROM (NEW.annotation->'instructions'))
EXECUTE FUNCTION revoke_stale_annotation_grants();
