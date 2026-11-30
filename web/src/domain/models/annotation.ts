import { z } from "zod";

import { modelAreaSchema } from "./area";
import { classListSchema } from "./classes";

export const annotationRegionSchema = z.strictObject({
  coreSize: z.number().int().min(16).max(2048),
  halo: z.number().int().min(0).max(2048),
  displayScale: z.number().int().min(1).max(4),
});

export const DEFAULT_ANNOTATION_REGION = {
  coreSize: 512,
  halo: 32,
  displayScale: 1,
} satisfies z.infer<typeof annotationRegionSchema>;

export const SEED_ANNOTATION_CONFIG = {
  ...DEFAULT_ANNOTATION_REGION,
  area: "dish" as const,
  classes: ["ungerminated", "germinated", "empty", "dead"],
  rules: `Identify the object, then its state, then its box. Box every visible seed
separately, whatever its state, and give each box one of four states. A seed is
germinated when a radicle or shoot has visibly broken through its coat, or when
it shows discernible swollen, plump, globular, or clustered developing tissue,
including early development (a long sprout is not required; roundness,
whiteness, or size alone is insufficient), and stays germinated whatever becomes
of it. A seed that has not germinated is empty when its coat holds no embryo,
flat or hollow with nothing filling it (paleness or translucence alone is
insufficient); dead when its embryo has visibly died, darkened, collapsed, or is
rotting; and ungerminated otherwise (identifiable ordinary seed morphology
without discernible growth). Mark a box uncertain when its state, outline, or
count cannot be told from the pixels; draw no box where a seed is more likely
absent. Enclose the complete visible seed body tightly together with any
radicle, shoot, or developing tissue belonging to it, keeping pale or thin coats
and tips before minimizing background. Seeds include opaque brown/gold, thin,
elongated, and pale yellow/translucent bodies with a coherent outline; exclude
paper fibers, folds, glare, and debris. Separate distinguishable touching seeds
at different angles; their rectangles may overlap naturally. Do not force an
expected count or mechanically shrink, expand, or pad boxes.`,
};

/** Complete visual task settings, shared by product assignments and standalone runs. */
export const annotationConfigSchema = annotationRegionSchema
  .extend({
    area: modelAreaSchema,
    classes: classListSchema,
    rules: z.string().trim().min(1),
  })
  .meta({ default: SEED_ANNOTATION_CONFIG });
