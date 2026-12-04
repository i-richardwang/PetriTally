import { z } from "zod";

import {
  observationImageRefSchema,
  observationRefSchema,
} from "../experiments/schema";
import { resourceIdSchema } from "../identifiers/schema";
import { imageDigestSchema } from "../images/schema";
import { IMAGE_SPLITS } from "../training/schema";

export const datasetIdSchema = z.uuid();

// Filename-safe because transfer and data roots address datasets by name.
export const DATASET_NAME_PATTERN = "[A-Za-z0-9][A-Za-z0-9._-]{0,79}";
const DATASET_NAME = new RegExp(`^${DATASET_NAME_PATTERN}$`);
export const datasetNameSchema = z
  .string()
  .regex(
    DATASET_NAME,
    "Dataset names use letters, numbers, dots, dashes, and underscores",
  );

export const datasetRefSchema = z.strictObject({
  dataset: datasetIdSchema,
});

export const datasetImageRefSchema = datasetRefSchema.extend({
  digest: imageDigestSchema,
});

export type DatasetImageRef = z.infer<typeof datasetImageRefSchema>;

export const datasetSchema = z.strictObject({
  id: datasetIdSchema,
  name: datasetNameSchema,
  modelId: resourceIdSchema,
});

export type Dataset = z.infer<typeof datasetSchema>;

export type NamedDataset = Pick<Dataset, "id" | "name">;

export const observationPhotographsSchema = z.union([
  z.array(observationImageRefSchema).min(1, "No images to add"),
  observationRefSchema,
]);

export type ObservationPhotographs = z.infer<
  typeof observationPhotographsSchema
>;

export const newDatasetImageAdditionSchema = z.strictObject({
  name: datasetNameSchema,
  images: observationPhotographsSchema,
});

export type NewDatasetImageAddition = z.infer<
  typeof newDatasetImageAdditionSchema
>;

export const datasetRequestSchema = z.strictObject({
  name: datasetNameSchema,
  modelId: resourceIdSchema,
});

export type DatasetRequest = z.infer<typeof datasetRequestSchema>;

export const datasetUpdateSchema = z.strictObject({
  dataset: datasetIdSchema,
  name: datasetNameSchema,
});

export type DatasetUpdate = z.infer<typeof datasetUpdateSchema>;

export const datasetImageAdditionSchema = z.strictObject({
  dataset: datasetIdSchema,
  images: observationPhotographsSchema,
});

export type DatasetImageAddition = z.infer<typeof datasetImageAdditionSchema>;

export const datasetImageAdditionResultSchema = z.strictObject({
  dataset: datasetSchema,
  added: z.number().int().nonnegative(),
  existing: z.number().int().nonnegative(),
});

export type DatasetImageAdditionResult = z.infer<
  typeof datasetImageAdditionResultSchema
>;

export const datasetImageRemovalSchema = z.strictObject({
  dataset: datasetIdSchema,
  digests: z.array(imageDigestSchema).min(1, "No images to remove"),
});

export type DatasetImageRemoval = z.infer<typeof datasetImageRemovalSchema>;

export const datasetImageRemovalResultSchema = z.strictObject({
  dataset: datasetSchema,
  removed: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
});

export type DatasetImageRemovalResult = z.infer<
  typeof datasetImageRemovalResultSchema
>;

export const datasetContentsSchema = z.strictObject({
  dataset: datasetSchema,
  images: z.array(
    z.strictObject({
      digest: imageDigestSchema,
      filename: z.string(),
      reviewed: z.boolean(),
      // Assigned when the image first enters a snapshot.
      split: z.enum(IMAGE_SPLITS).nullable(),
      // Unclear images are still included in training.
      unclear: z.boolean(),
    }),
  ),
});

export type DatasetContents = z.infer<typeof datasetContentsSchema>;

export const datasetListRequestSchema = z.strictObject({
  modelId: resourceIdSchema.optional(),
});
