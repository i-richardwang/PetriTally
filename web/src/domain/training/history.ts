import { z } from "zod";

import { MAX_CORPUS_IMAGES } from "../corpus/limits";
import { resourceIdSchema, sha256Schema } from "../identifiers/schema";
import { imageDigestSchema } from "../images/schema";
import { timestampSchema } from "../time";
import { trainingEpochReportSchema, trainingRecipeSchema } from "./schema";

/** Nonempty partial objects have the same constraint in Zod and portable JSON Schema. */
function atLeastProperties<T extends z.ZodObject>(object: T, count: number) {
  return object
    .refine(
      (value) =>
        Object.values(value).filter((entry) => entry !== undefined).length >=
        count,
      "An epoch must contain a measured metric",
    )
    .meta({ minProperties: count });
}
const partialLoss = atLeastProperties(
  trainingEpochReportSchema.shape.train.partial(),
  1,
);
const observation = trainingEpochReportSchema.partial().extend({
  epoch: trainingEpochReportSchema.shape.epoch,
  train: partialLoss.optional(),
  val: partialLoss.optional(),
});
export const epochObservationSchema = atLeastProperties(observation, 2);
export type EpochObservation = z.infer<typeof epochObservationSchema>;
export const observedEpochSchema = atLeastProperties(
  observation.extend({ recordedAt: timestampSchema }),
  3,
);
export type ObservedEpoch = z.infer<typeof observedEpochSchema>;

export const externalCorpusSchema = z.strictObject({
  trainDigests: z.array(imageDigestSchema).max(MAX_CORPUS_IMAGES).optional(),
  fingerprint: sha256Schema.nullable(),
  snapshotId: resourceIdSchema.nullable(),
  description: z.string().min(1).max(4000),
});
export type ExternalCorpus = z.infer<typeof externalCorpusSchema>;

export const offlineRunSchema = z.strictObject({
  kind: z.literal("offline"),
  id: resourceIdSchema,
  modelId: resourceIdSchema,
  createdAt: timestampSchema,
  recipe: trainingRecipeSchema,
  externalCorpus: externalCorpusSchema,
});
export type OfflineRun = z.infer<typeof offlineRunSchema>;

const epochsSchema = z.array(epochObservationSchema).max(300).default([]);
export const historyBatchSchema = z.strictObject({
  runId: resourceIdSchema.optional(),
  epochs: epochsSchema,
});
export type TrainingHistoryBatch = z.infer<typeof historyBatchSchema>;

const trainingInputsSchema = z.strictObject({
  recipe: trainingRecipeSchema,
  corpus: externalCorpusSchema,
});
export type TrainingInputs = z.infer<typeof trainingInputsSchema>;

export const trainingRecordSpecSchema = trainingInputsSchema.extend({
  runId: resourceIdSchema,
});
export const recordImportSchema = z.strictObject({
  model: resourceIdSchema,
  target: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("record"),
      runId: resourceIdSchema,
      inputs: trainingInputsSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal("version"),
      versionId: resourceIdSchema,
      runId: resourceIdSchema.optional(),
      selectedEpoch: z.int().positive().optional(),
    }),
  ]),
  epochs: epochsSchema,
});
export type RecordImport = z.infer<typeof recordImportSchema>;
