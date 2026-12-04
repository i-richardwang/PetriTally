import { z } from "zod";

/** `dish` restricts annotation, training, and inference to the culture dish crop; `image` uses the full frame. */
export const MODEL_AREAS = ["image", "dish"] as const;
export const modelAreaSchema = z.enum(MODEL_AREAS);
export type ModelArea = z.infer<typeof modelAreaSchema>;
