import { SEED_ANNOTATION_CONFIG } from "./annotation";
import { DEFAULT_MODEL_ANNOTATION, modelSchema } from "./schema";

export const SEED_DETECTOR_MODEL_ID = "seed-detector";

export const SEED_DETECTOR = modelSchema.parse({
  id: SEED_DETECTOR_MODEL_ID,
  name: "Seed germination",
  classes: SEED_ANNOTATION_CONFIG.classes,
  // Exclude "empty" (no embryo) from default germination counts.
  countedClasses: ["ungerminated", "germinated", "dead"],
  area: SEED_ANNOTATION_CONFIG.area,
  annotation: {
    ...DEFAULT_MODEL_ANNOTATION,
    instructions: SEED_ANNOTATION_CONFIG.instructions,
  },
});
