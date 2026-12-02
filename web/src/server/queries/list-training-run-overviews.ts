import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";

import type { TrainingRunOverview } from "../../domain/training/read-model";
import { database, type Executor } from "../infra/db/client";
import {
  datasetSnapshots,
  datasets,
  modelVersions,
  trainingEpochs,
  trainingJobs,
  trainingRecords,
} from "../infra/db/schema";
import { toTrainingRecord } from "../training/public";

/** One row per record, including runs with no job or published version. */
export async function listTrainingRunOverviews(
  of: { datasetId: string } | { modelId: string },
  db?: Executor,
): Promise<TrainingRunOverview[]> {
  db ??= await database();
  const stream = sql`${trainingEpochs.runId} = ${trainingRecords.id} and ${trainingEpochs.attempt} is not distinct from ${trainingJobs.attempt}`;
  const best = db
    .select({
      map50: trainingEpochs.map50,
      map50To95: trainingEpochs.map50To95,
    })
    .from(trainingEpochs)
    .where(and(stream, isNotNull(trainingEpochs.fitness)))
    .orderBy(desc(trainingEpochs.fitness), asc(trainingEpochs.epoch))
    .limit(1)
    .as("best_epoch");
  const rows = await db
    .select({
      dataset: { id: datasets.id, name: datasets.name },
      record: trainingRecords,
      job: trainingJobs,
      versionId: sql<
        string | null
      >`(select ${modelVersions.id} from ${modelVersions} where ${modelVersions.trainingRecordId} = ${trainingRecords.id} order by ${modelVersions.createdAt} desc, ${modelVersions.id} limit 1)`,
      completed: sql<number>`(select count(*)::integer from ${trainingEpochs} where ${stream})`,
      bestMap50: best.map50,
      bestMap50To95: best.map50To95,
    })
    .from(trainingRecords)
    .leftJoin(trainingJobs, eq(trainingJobs.id, trainingRecords.id))
    .leftJoinLateral(best, sql`true`)
    .leftJoin(
      datasetSnapshots,
      eq(datasetSnapshots.id, trainingRecords.datasetSnapshotId),
    )
    .leftJoin(datasets, eq(datasets.id, datasetSnapshots.datasetId))
    .where(
      "datasetId" in of
        ? eq(datasets.id, of.datasetId)
        : eq(trainingRecords.modelId, of.modelId),
    )
    .orderBy(desc(trainingRecords.createdAt), desc(trainingRecords.id))
    .limit(100);
  return rows.map(
    ({
      dataset,
      record,
      job,
      versionId,
      completed,
      bestMap50,
      bestMap50To95,
    }) => ({
      dataset,
      ...toTrainingRecord(record, job),
      completed,
      versionId,
      best:
        bestMap50 === null && bestMap50To95 === null
          ? null
          : { map50: bestMap50, map50To95: bestMap50To95 },
    }),
  );
}
