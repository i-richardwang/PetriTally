import { z } from "zod";

import { canonicalJson } from "../../lib/json/canonical";
import { resourceIdSchema, sha256Schema } from "../identifiers/schema";
import type { RuntimeDescriptor } from "../inference/schema";
import { timestampSchema } from "../time";
import {
  detectionValidationSchema,
  trainingRecipeSchema,
} from "../training/schema";
import {
  annotationRegionSchema,
  DEFAULT_ANNOTATION_REGION,
} from "./annotation";
import { type ModelArea, modelAreaSchema } from "./area";
import { bundleProvenanceSchema } from "./bundle";
import { classesAmong, classListSchema } from "./classes";
import { inferenceSettingsSchema } from "./inference";

const modelAnnotationFields = annotationRegionSchema.extend({
  instructions: z.string().trim(),
});
const modelAnnotationSchema = modelAnnotationFields.refine(
  (v) => v.halo <= v.coreSize,
  "Context cannot exceed core size",
);

export const DEFAULT_MODEL_ANNOTATION = {
  instructions: "",
  ...DEFAULT_ANNOTATION_REGION,
} satisfies ModelAnnotation;

export const DEFAULT_MODEL_AREA = "image" satisfies ModelArea;

export const modelSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    id: resourceIdSchema,
    name: z.string().min(1),
    task: z.literal("object_detection"),
    classes: classListSchema,
    /** Default subset of `classes` included in observation counts. */
    countedClasses: classListSchema,
    area: modelAreaSchema,
    annotation: modelAnnotationSchema,
  })
  .refine((model) => classesAmong(model.countedClasses, model.classes), {
    path: ["countedClasses"],
    message: "Counted classes must be the model's, in the model's order",
  });

export const modelRequestSchema = z.strictObject({
  id: resourceIdSchema,
  name: z.string().min(1),
  classes: classListSchema,
  countedClasses: classListSchema.optional(),
  area: modelAreaSchema.optional(),
  annotation: modelAnnotationFields.partial().optional(),
});

/** Applies only to newly created observations, snapshots, and runs; existing records keep their prior settings. */
export const modelSettingsRequestSchema = z.strictObject({
  model: resourceIdSchema,
  countedClasses: classListSchema,
  area: modelAreaSchema,
  annotation: modelAnnotationSchema,
});

export const modelRefSchema = z.strictObject({ model: resourceIdSchema });

export const modelVersionRefSchema = z.strictObject({
  model: resourceIdSchema,
  version: resourceIdSchema,
});

const traditionalArtifactSchema = z.strictObject({
  kind: z.literal("traditional"),
  digest: sha256Schema,
});

const ultralyticsArtifactSchema = z.strictObject({
  kind: z.literal("ultralytics"),
  digest: sha256Schema,
  weights: z.strictObject({
    digest: sha256Schema,
    bytes: z.number().int().positive(),
  }),
  inference: inferenceSettingsSchema,
  validation: detectionValidationSchema,
  training: trainingRecipeSchema,
});

export const modelArtifactSchema = z.discriminatedUnion("kind", [
  traditionalArtifactSchema,
  ultralyticsArtifactSchema,
]);

const modelVersionIdentity = {
  schemaVersion: z.literal(1),
  id: resourceIdSchema,
  modelId: resourceIdSchema,
  /** Subset of the model's `classes`, preserved in the model's declared order. */
  classes: classListSchema,
  createdAt: timestampSchema,
};

export const modelVersionSchema = z.union([
  z.strictObject({
    ...modelVersionIdentity,
    source: z.strictObject({
      kind: z.literal("builtin"),
      definition: resourceIdSchema,
    }),
    artifact: traditionalArtifactSchema,
  }),
  z.strictObject({
    ...modelVersionIdentity,
    source: z.strictObject({
      kind: z.literal("training_run"),
      trainingRunId: resourceIdSchema,
      trainingAttempt: z.number().int().positive(),
      datasetSnapshotId: resourceIdSchema,
    }),
    artifact: ultralyticsArtifactSchema,
  }),
  z.strictObject({
    ...modelVersionIdentity,
    source: z.strictObject({
      kind: z.literal("import"),
      bundleDigest: sha256Schema,
      provenance: bundleProvenanceSchema,
    }),
    artifact: ultralyticsArtifactSchema,
  }),
]);

export type Model = z.infer<typeof modelSchema>;
export type ModelAnnotation = z.infer<typeof modelAnnotationSchema>;
export type ModelRequest = z.infer<typeof modelRequestSchema>;
export type ModelSettingsRequest = z.infer<typeof modelSettingsRequestSchema>;
export type ModelRef = z.infer<typeof modelRefSchema>;
export type ModelVersionRef = z.infer<typeof modelVersionRefSchema>;
export type ModelVersion = z.infer<typeof modelVersionSchema>;
export type ModelArtifact = z.infer<typeof modelArtifactSchema>;

export function sameModel(left: Model, right: Model): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

export function sameModelVersion(
  left: ModelVersion,
  right: ModelVersion,
): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

export function supportsRuntime(
  artifact: ModelArtifact,
  runtime: RuntimeDescriptor,
): boolean {
  return (
    (artifact.kind === "traditional" && runtime.adapter === "traditional") ||
    (artifact.kind === "ultralytics" && runtime.adapter === "ultralytics")
  );
}

export function validationMetric(
  artifact: ModelArtifact,
  name: "map50" | "map50To95",
): number | null {
  if (artifact.kind !== "ultralytics") return null;
  return artifact.validation[name];
}
