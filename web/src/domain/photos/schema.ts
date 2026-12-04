import { z } from "zod";

import { imageDigestSchema, imageFilenameSchema } from "../images/schema";
import { timestampSchema } from "../time";

const photoBatchIdSchema = z.uuid();

const photoBatchNameSchema = z
  .string()
  .trim()
  .min(1, "A batch needs a name")
  .max(120, "The name is too long");

export const photoBatchRequestSchema = z.strictObject({
  name: photoBatchNameSchema,
});

export type PhotoBatchRequest = z.infer<typeof photoBatchRequestSchema>;

export const photoBatchRefSchema = z.strictObject({
  batch: photoBatchIdSchema,
});

export type PhotoBatchRef = z.infer<typeof photoBatchRefSchema>;

/** Owner-scoped staging batch of uploaded images not yet assigned to an experiment. */
export const photoBatchSchema = z.strictObject({
  id: photoBatchIdSchema,
  name: photoBatchNameSchema,
  createdAt: timestampSchema,
});

export type PhotoBatch = z.infer<typeof photoBatchSchema>;

export const batchPhotoRefSchema = photoBatchRefSchema.extend({
  digest: imageDigestSchema,
});

export type BatchPhotoRef = z.infer<typeof batchPhotoRefSchema>;

export const batchPhotoAdditionSchema = batchPhotoRefSchema.extend({
  filename: imageFilenameSchema,
});

export type BatchPhotoAddition = z.infer<typeof batchPhotoAdditionSchema>;
