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
	CONSTRAINT "model_samples_model_id_image_id_pk" PRIMARY KEY("model_id","image_id"),
	CONSTRAINT "model_samples_split_check" CHECK ("model_samples"."split" is null or "model_samples"."split" in ('train', 'val'))
);
--> statement-breakpoint
ALTER TABLE "dataset_snapshots" DROP CONSTRAINT "dataset_snapshots_dataset_id_model_id_datasets_id_model_id_fk";
--> statement-breakpoint
DROP INDEX "dataset_snapshots_dataset_idx";--> statement-breakpoint
ALTER TABLE "dataset_snapshots" ADD COLUMN "scope_label" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "model_sample_tag_items" ADD CONSTRAINT "tag_items_tag_fk" FOREIGN KEY ("tag_id","model_id") REFERENCES "public"."model_sample_tags"("id","model_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_sample_tag_items" ADD CONSTRAINT "tag_items_sample_fk" FOREIGN KEY ("model_id","image_id") REFERENCES "public"."model_samples"("model_id","image_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_sample_tags" ADD CONSTRAINT "model_sample_tags_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_samples" ADD CONSTRAINT "model_samples_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_samples" ADD CONSTRAINT "model_samples_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tag_items_sample_idx" ON "model_sample_tag_items" USING btree ("model_id","image_id");--> statement-breakpoint
CREATE UNIQUE INDEX "model_sample_tags_name" ON "model_sample_tags" USING btree ("model_id",lower("name"));--> statement-breakpoint
CREATE INDEX "model_samples_image_idx" ON "model_samples" USING btree ("image_id");--> statement-breakpoint
CREATE INDEX "model_samples_split_idx" ON "model_samples" USING btree ("model_id","split");--> statement-breakpoint
ALTER TABLE "dataset_snapshots" ADD CONSTRAINT "dataset_snapshots_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dataset_snapshots_model_idx" ON "dataset_snapshots" USING btree ("model_id");--> statement-breakpoint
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
INSERT INTO model_sample_tag_items (tag_id, model_id, image_id)
SELECT i.dataset_id, d.model_id, i.image_id FROM dataset_images i JOIN datasets d ON d.id = i.dataset_id;
--> statement-breakpoint
UPDATE dataset_snapshots s SET scope_label = d.name FROM datasets d WHERE s.dataset_id = d.id;
--> statement-breakpoint
DROP TABLE dataset_images;
--> statement-breakpoint
DROP TABLE datasets;
--> statement-breakpoint
ALTER TABLE "dataset_snapshots" DROP COLUMN "dataset_id";
--> statement-breakpoint
ALTER TABLE "training_jobs" ADD COLUMN "scope_label" text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE training_jobs j SET scope_label = s.scope_label
FROM dataset_snapshots s WHERE s.id = j.dataset_snapshot_id;
