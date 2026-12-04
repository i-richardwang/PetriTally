import { z } from "zod";

import { sha256Schema } from "../identifiers/schema";

export const imageDigestSchema = sha256Schema;

export const imageRefSchema = z.strictObject({
  digest: imageDigestSchema,
});

export type ImageRef = z.infer<typeof imageRefSchema>;

export const imageFilenameSchema = z
  .string()
  .min(1, "Invalid image filename")
  .max(255, "Invalid image filename")
  .refine(
    (filename) =>
      filename !== "." && filename !== ".." && !/[\\/\0]/.test(filename),
    "Invalid image filename",
  );

export const imageFrameSchema = imageRefSchema.extend({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
