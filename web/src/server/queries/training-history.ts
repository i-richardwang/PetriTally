import { and, desc, eq, sql } from "drizzle-orm";

import { database, type Executor, inSnapshot } from "../infra/db/client";
import {
  datasetSnapshots,
  modelVersions,
  trainingJobs,
  trainingRecords,
} from "../infra/db/schema";
import { listTrainingEpochs, toTrainingRecord } from "../training/public";

export function readTrainingHistory(
  { runId, modelId }: { runId: string; modelId?: string },
  db?: Executor,
) {
  return inSnapshot(db, async (db) => {
    const [row] = await db
      .select({
        record: trainingRecords,
        job: trainingJobs,
        scopeLabel: sql<
          string | null
        >`coalesce(${trainingJobs.scopeLabel},${datasetSnapshots.scopeLabel})`,
      })
      .from(trainingRecords)
      .leftJoin(trainingJobs, eq(trainingJobs.id, trainingRecords.id))
      .leftJoin(
        datasetSnapshots,
        eq(datasetSnapshots.id, trainingRecords.datasetSnapshotId),
      )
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
      scopeLabel: row.scopeLabel,
      epochs: await listTrainingEpochs(runId, row.job?.attempt ?? null, db),
      outputs,
    };
  });
}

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
