import { z } from "zod";

import type { ModelArea } from "./area";

/** Frame mode fixed at training time, independent of later changes to the model's `area`. */
export const inferenceModeSchema = z.enum(["whole_image", "dish"]);
export type InferenceMode = z.infer<typeof inferenceModeSchema>;

export const inferenceSettingsSchema = z.strictObject({
  confidence: z.number().finite().min(0).max(1),
  /** Long-edge target resolution in pixels. */
  imageSize: z.number().int().positive(),
  /** Square tile size in pixels; omitted for whole-frame inference. */
  tileSize: z.number().int().positive().optional(),
  /** Per-frame detection cap (applied per tile when `tileSize` is set). */
  maxDetections: z.number().int().positive(),
  endToEnd: z.boolean(),
  mode: inferenceModeSchema,
});

export function inferenceModeForArea(area: ModelArea): InferenceMode {
  return area === "dish" ? "dish" : "whole_image";
}
