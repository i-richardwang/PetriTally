import { z } from "zod";

const count = z.number().int().min(0);

/** Reference counts across all entities referencing a model; deletion requires all counts to be zero. */
const modelRecordsSchema = z.strictObject({
  annotationRuns: count,
  trainingSnapshots: count,
  versions: count,
  experiments: count,
  annotations: count,
  revisions: count,
  changesets: count,
  samples: count,
  trainingRuns: count,
  uploads: count,
});

export type ModelRecords = z.infer<typeof modelRecordsSchema>;

export type ModelRecordKind = keyof ModelRecords;

export const MODEL_RECORD_KINDS = Object.keys(
  modelRecordsSchema.shape,
) as ModelRecordKind[];
