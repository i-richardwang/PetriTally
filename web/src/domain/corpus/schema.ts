import { z } from "zod";

import {
  observationImageRefSchema,
  observationRefSchema,
} from "../experiments/schema";
import { imageDigestSchema } from "../images/schema";
import { modelRefSchema } from "../models/schema";
import { IMAGE_SPLITS } from "../training/schema";

export const tagNameSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) => [...value].length <= 80,
    "Tag must contain at most 80 characters",
  )
  .meta({ maxLength: 80 });
export const tagSchema = z.strictObject({ id: z.uuid(), name: tagNameSchema });
export type ModelTag = z.infer<typeof tagSchema>;
export const tagRefSchema = modelRefSchema.extend({ tag: z.uuid() });
export const createTagSchema = modelRefSchema.extend({ name: tagNameSchema });
export const renameTagSchema = tagRefSchema.extend({ name: tagNameSchema });
export const splitSchema = modelRefSchema.extend({
  digest: imageDigestSchema,
  split: z.enum(IMAGE_SPLITS),
});
export const sampleSelectionSchema = modelRefSchema.extend({
  digests: z.array(imageDigestSchema).min(1),
});
export const tagSelectionSchema = sampleSelectionSchema.extend({
  tag: z.uuid(),
});
export const observationPhotographsSchema = z.union([
  z.array(observationImageRefSchema).min(1),
  observationRefSchema,
]);
export type ObservationPhotographs = z.infer<
  typeof observationPhotographsSchema
>;
export const addSamplesSchema = modelRefSchema.extend({
  images: z.union([
    z
      .array(
        z.strictObject({
          digest: imageDigestSchema,
          filename: z.string().min(1),
        }),
      )
      .min(1),
    observationPhotographsSchema,
    z.strictObject({ experiment: observationRefSchema.shape.experiment }),
  ]),
  tags: z.array(z.uuid()).optional(),
  newTag: tagNameSchema.optional(),
});
export type AddSamples = z.infer<typeof addSamplesSchema>;
