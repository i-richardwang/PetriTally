import { z } from "zod";

import { annotationSchema } from "../annotation/schema";
import { detectionResultSchema } from "../detection/schema";
import { resourceIdSchema } from "../identifiers/schema";
import { MAX_IMAGE_BYTES } from "../images/canonical";
import { imageCoverageSchema } from "../images/coverage";
import { imageDigestSchema } from "../images/schema";
import { modelAreaSchema } from "../models/area";
import { classListSchema } from "../models/classes";
import { IMAGE_SPLITS } from "../training/schema";
import { CorpusManifestTooLargeError } from "./errors";
import { MAX_CORPUS_IMAGES } from "./limits";
import { tagNameSchema } from "./schema";

export const MAX_CORPUS_MANIFEST_BYTES = 16 * 1024 * 1024;

// On import, only memberships, annotations, and unclear flags are applied; detections and coverage are export-only.
const corpusManifestImageSchema = z
  .strictObject({
    digest: imageDigestSchema,
    width: z.int().positive(),
    height: z.int().positive(),
    filename: z.string().min(1),
    bytes: z.int().positive().max(MAX_IMAGE_BYTES),
    split: z.enum(IMAGE_SPLITS).nullable(),
    coverage: imageCoverageSchema.nullable(),
    detection: detectionResultSchema.nullable(),
    annotation: annotationSchema.nullable(),
    unclear: z.boolean(),
  })
  .superRefine((image, context) => {
    for (const [field, document] of [
      ["detection", image.detection],
      ["annotation", image.annotation],
    ] as const) {
      if (!document) continue;
      if (document.image.digest !== image.digest) {
        context.addIssue({
          code: "custom",
          path: [field, "image", "digest"],
          message: `${field} describes another image`,
        });
      }
      if (
        document.image.width !== image.width ||
        document.image.height !== image.height
      ) {
        context.addIssue({
          code: "custom",
          path: [field, "image"],
          message: `${field} dimensions differ from the image`,
        });
      }
    }
  });

export const corpusManifestSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    model: z.strictObject({
      id: resourceIdSchema,
      classes: classListSchema,
      area: modelAreaSchema,
    }),
    tag: tagNameSchema.nullable(),
    images: z.array(corpusManifestImageSchema).max(MAX_CORPUS_IMAGES),
  })
  .superRefine((manifest, context) => {
    const classes = new Set(manifest.model.classes);
    const digests = new Set<string>();
    manifest.images.forEach((image, imageIndex) => {
      if (digests.has(image.digest)) {
        context.addIssue({
          code: "custom",
          path: ["images", imageIndex, "digest"],
          message: `Duplicate image digest: ${image.digest}`,
        });
      }
      digests.add(image.digest);
      for (const field of ["detection", "annotation"] as const) {
        image[field]?.instances.forEach((instance, instanceIndex) => {
          if (classes.has(instance.class)) return;
          context.addIssue({
            code: "custom",
            path: [
              "images",
              imageIndex,
              field,
              "instances",
              instanceIndex,
              "class",
            ],
            message: `${field} uses unknown class ${instance.class}`,
          });
        });
      }
    });
  });

export type CorpusManifest = z.infer<typeof corpusManifestSchema>;

export function checkManifestImageCount(count: number) {
  if (count > MAX_CORPUS_IMAGES)
    throw new CorpusManifestTooLargeError(
      `Corpus manifest exceeds ${MAX_CORPUS_IMAGES} images`,
    );
}

export function encodeCorpusManifest(
  manifest: CorpusManifest,
): Uint8Array<ArrayBuffer> {
  checkManifestImageCount(manifest.images.length);
  const document = corpusManifestSchema.parse(manifest);
  const bytes = new TextEncoder().encode(`${JSON.stringify(document)}\n`);
  if (bytes.byteLength > MAX_CORPUS_MANIFEST_BYTES) {
    throw new CorpusManifestTooLargeError(
      `Corpus manifest exceeds ${MAX_CORPUS_MANIFEST_BYTES / (1024 * 1024)} MiB`,
    );
  }
  return bytes;
}
