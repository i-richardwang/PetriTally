import { eq, getTableColumns } from "drizzle-orm";

import type { TrainingRecord } from "../../domain/training/read-model";
import {
  type TrainingRecipe,
  type TrainingRun,
  trainingRunSchema,
} from "../../domain/training/schema";
import type { Executor } from "../infra/db/client";
import { trainingJobs, trainingRecords } from "../infra/db/schema";

/** Every managed read and state transition uses the recipe of the same immutable record. */
export const jobFields = {
  ...getTableColumns(trainingJobs),
  createdAt: trainingRecords.createdAt,
  recipe: trainingRecords.recipe,
};
export const jobRecord = eq(trainingJobs.id, trainingRecords.id);
export function selectTrainingJob(db: Executor) {
  return db
    .select(jobFields)
    .from(trainingJobs)
    .innerJoin(trainingRecords, jobRecord);
}

export function toTrainingRun(
  row: typeof trainingJobs.$inferSelect & {
    createdAt: Date;
    recipe: TrainingRecipe;
  },
): TrainingRun {
  const state = (() => {
    switch (row.status) {
      case "paused":
      case "cancelled":
      case "queued":
        return { status: row.status };
      case "running":
        return {
          status: row.status,
          workerId: row.workerId,
          sessionId: row.sessionId,
          leaseExpiresAt: row.leaseExpiresAt?.toISOString(),
          phase: row.phase,
          progress: row.progress,
        };
      case "succeeded":
        return { status: row.status, modelVersionId: row.modelVersionId };
      case "failed":
        return { status: row.status, error: row.error };
    }
  })();
  return trainingRunSchema.parse({
    schemaVersion: 1,
    id: row.id,
    modelId: row.modelId,
    datasetSnapshotId: row.datasetSnapshotId,
    createdAt: row.createdAt.toISOString(),
    attempt: row.attempt,
    targetWorkerId: row.targetWorkerId,
    lastProgressAt: row.lastProgressAt?.toISOString() ?? null,
    checkpoint: row.checkpoint,
    recipe: row.recipe,
    state,
  });
}

/** Project either source into the run document returned by the read APIs. */
export function toTrainingRecord(
  record: typeof trainingRecords.$inferSelect,
  job: typeof trainingJobs.$inferSelect | null,
): TrainingRecord {
  if (job)
    return {
      kind: "managed",
      run: toTrainingRun({
        ...job,
        createdAt: record.createdAt,
        recipe: record.recipe,
      }),
    };
  if (!record.externalDataset)
    throw new Error("Managed training record has no job");
  return {
    kind: "offline",
    run: {
      id: record.id,
      modelId: record.modelId,
      createdAt: record.createdAt.toISOString(),
      recipe: record.recipe,
      externalDataset: record.externalDataset,
    },
  };
}
