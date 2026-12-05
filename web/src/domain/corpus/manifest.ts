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
import { DatasetManifestTooLargeError } from "./errors";
import { MAX_DATASET_IMAGES } from "./limits";
import { tagNameSchema } from "./schema";

export const MAX_DATASET_MANIFEST_BYTES = 16 * 1024 * 1024;

// On import, only memberships, annotations, and unclear flags are applied; detections and coverage are export-only.
const datasetManifestImageSchema = z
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

export const datasetManifestSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    dataset: z.union([resourceIdSchema, tagNameSchema]),
    model: z.strictObject({
      id: resourceIdSchema,
      classes: classListSchema,
      area: modelAreaSchema,
    }),
    images: z.array(datasetManifestImageSchema).max(MAX_DATASET_IMAGES),
  })
  .superRefine((dataset, context) => {
    if (
      dataset.dataset.toLowerCase() !== dataset.model.id.toLowerCase() &&
      !tagNameSchema.safeParse(dataset.dataset).success
    ) {
      context.addIssue({
        code: "custom",
        path: ["dataset"],
        message: "Archive scope must be a valid tag name",
      });
    }
    const classes = new Set(dataset.model.classes);
    const digests = new Set<string>();
    dataset.images.forEach((image, imageIndex) => {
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

export type DatasetManifest = z.infer<typeof datasetManifestSchema>;

export function checkManifestImageCount(count: number) {
  if (count > MAX_DATASET_IMAGES)
    throw new DatasetManifestTooLargeError(
      `Dataset manifest exceeds ${MAX_DATASET_IMAGES} images`,
    );
}

export function encodeDatasetManifest(
  manifest: DatasetManifest,
): Uint8Array<ArrayBuffer> {
  checkManifestImageCount(manifest.images.length);
  const document = datasetManifestSchema.parse(manifest);
  const bytes = new TextEncoder().encode(`${JSON.stringify(document)}\n`);
  if (bytes.byteLength > MAX_DATASET_MANIFEST_BYTES) {
    throw new DatasetManifestTooLargeError(
      `Dataset manifest exceeds ${MAX_DATASET_MANIFEST_BYTES / (1024 * 1024)} MiB`,
    );
  }
  return bytes;
}
