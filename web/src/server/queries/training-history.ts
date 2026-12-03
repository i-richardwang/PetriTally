import { and, desc, eq } from "drizzle-orm";

import { database, type Executor, inSnapshot } from "../infra/db/client";
import {
  datasetSnapshots,
  datasets,
  modelVersions,
  trainingJobs,
  trainingRecords,
} from "../infra/db/schema";
import { listTrainingEpochs, toTrainingRecord } from "../training/public";

/** Training facts shared by the agent API and workbench, independent of the scheduler. */
export function readTrainingHistory(
  { runId, modelId }: { runId: string; modelId?: string },
  db?: Executor,
) {
  return inSnapshot(db, async (db) => {
    const [row] = await db
      .select({
        record: trainingRecords,
        job: trainingJobs,
        dataset: {
          id: datasets.id,
          name: datasets.name,
          modelId: datasets.modelId,
        },
      })
      .from(trainingRecords)
      .leftJoin(trainingJobs, eq(trainingJobs.id, trainingRecords.id))
      .leftJoin(
        datasetSnapshots,
        eq(datasetSnapshots.id, trainingRecords.datasetSnapshotId),
      )
      .leftJoin(datasets, eq(datasets.id, datasetSnapshots.datasetId))
      .where(
        and(
          eq(trainingRecords.id, runId),
          modelId === undefined
            ? undefined
            : eq(trainingRecords.modelId, modelId),
        ),
      );
    if (!row) return null;
    const outputs = await db
      .select({
        id: modelVersions.id,
        selectedEpoch: modelVersions.selectedEpoch,
      })
      .from(modelVersions)
      .where(eq(modelVersions.trainingRecordId, runId))
      .orderBy(desc(modelVersions.createdAt), modelVersions.id);
    return {
      ...toTrainingRecord(row.record, row.job),
      dataset: row.dataset,
      epochs: await listTrainingEpochs(runId, row.job?.attempt ?? null, db),
      outputs,
    };
  });
}

/** The agent list needs only the run documents. Epochs and outputs are read on demand. */
export async function listModelTrainingRuns(modelId: string) {
  const db = await database();
  const rows = await db
    .select({ record: trainingRecords, job: trainingJobs })
    .from(trainingRecords)
    .leftJoin(trainingJobs, eq(trainingJobs.id, trainingRecords.id))
    .where(eq(trainingRecords.modelId, modelId))
    .orderBy(desc(trainingRecords.createdAt), desc(trainingRecords.id))
    .limit(100);
  return rows.map(({ record, job }) => toTrainingRecord(record, job).run);
}
