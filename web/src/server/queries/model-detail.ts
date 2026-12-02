import { desc, eq, sql } from "drizzle-orm";

import type {
  ModelDetail,
  VersionComparison,
  VersionComparisonDetail,
  VersionOverview,
} from "../../domain/models/read-model";
import { listDatasetOverviews } from "../datasets/public";
import { type Executor, snapshot } from "../infra/db/client";
import {
  datasetSnapshotImages,
  models,
  modelVersions,
  trainingRecords,
} from "../infra/db/schema";
import {
  modelRecordCounts,
  readCurrentVersionId,
  toModel,
  toModelRecords,
  toModelVersion,
} from "../models/public";
import { findVersionComparisons } from "./find-version-comparisons";
import { listTrainingRunOverviews } from "./list-training-run-overviews";

/**
 * Everything one model's page shows: its versions with how many images
 * trained each, which one reads and how each candidate compares with it,
 * the training sets that train it, and their runs.
 */
export async function modelDetail(
  modelId: string,
): Promise<ModelDetail | null> {
  return snapshot(async (db) => {
    const [row] = await db
      .select({ model: models, ...modelRecordCounts(models.id, db) })
      .from(models)
      .where(eq(models.id, modelId));
    if (!row) return null;
    const entry = { model: toModel(row.model), records: toModelRecords(row) };
    const [versions, datasets, runs] = await Promise.all([
      listVersionOverviews(modelId, db),
      listDatasetOverviews(modelId, db),
      listTrainingRunOverviews({ modelId }, db),
    ]);
    return { ...entry, versions, datasets, runs };
  });
}

async function listVersionOverviews(
  modelId: string,
  db: Executor,
): Promise<VersionOverview[]> {
  const [versions, currentVersionId, comparisons] = await Promise.all([
    db
      .select({
        version: modelVersions,
        images: sql<
          number | null
        >`case when ${trainingRecords.datasetSnapshotId} is not null then
        (select count(*)::int from ${datasetSnapshotImages} where ${datasetSnapshotImages.snapshotId} = ${trainingRecords.datasetSnapshotId}) end`,
      })
      .from(modelVersions)
      .leftJoin(
        trainingRecords,
        eq(trainingRecords.id, modelVersions.trainingRecordId),
      )
      .where(eq(modelVersions.modelId, modelId))
      .orderBy(desc(modelVersions.createdAt), desc(modelVersions.id)),
    readCurrentVersionId(modelId, db),
    findVersionComparisons(modelId, undefined, db),
  ]);
  return versions.map(({ version, images }) => ({
    version: toModelVersion(version),
    training: version.trainingRecordId
      ? { runId: version.trainingRecordId, images }
      : null,
    current: version.id === currentVersionId,
    comparison: summary(comparisons.get(version.id)),
  }));
}

/** A comparison without its images, which the page asks for one version at a time. */
function summary(
  detail: VersionComparisonDetail | undefined,
): VersionComparison | null {
  if (!detail) return null;
  const { images: _images, ...comparison } = detail;
  return comparison;
}
