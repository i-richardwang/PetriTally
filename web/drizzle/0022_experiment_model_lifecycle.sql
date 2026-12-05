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
ALTER TABLE "experiments" ADD COLUMN "model_id" text;--> statement-breakpoint
ALTER TABLE "experiments" ADD COLUMN "pinned_version_id" text;--> statement-breakpoint
ALTER TABLE "experiments" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
-- Models are normally seeded after migrations. A legacy database containing
-- experiments but no models needs a valid binding before NOT NULL is enforced.
INSERT INTO models (id, name, task, classes, counted_classes, area, annotation)
SELECT 'seed-detector',
       'Seed germination',
       'object_detection',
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
ALTER TABLE experiments ALTER COLUMN model_id SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_pinned_version_fk" FOREIGN KEY ("pinned_version_id","model_id") REFERENCES "public"."model_versions"("id","model_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experiments_model_idx" ON "experiments" USING btree ("model_id");--> statement-breakpoint
CREATE INDEX "experiments_archived_idx" ON "experiments" USING btree ("archived_at");--> statement-breakpoint
ALTER TABLE "experiment_observations" DROP COLUMN "model_id";
