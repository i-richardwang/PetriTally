import { desc, eq, sql } from "drizzle-orm";

import type {
  ModelDetail,
  VersionComparison,
  VersionComparisonImages,
  VersionOverview,
} from "../../domain/models/read-model";
import {
  countFrozenChangesets,
  pendingImageDigests,
} from "../annotations/public";
import { listDatasetOverviews } from "../datasets/public";
import { type Executor, snapshot } from "../infra/db/client";
import {
  datasetSnapshotImages,
  experimentObservations,
  experiments,
  experimentUnits,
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
import { experimentChildCount } from "./list-experiment-overviews";
import { listTrainingRunOverviews } from "./list-training-run-overviews";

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
    const [versions, datasets, runs, batches, queue, linked] =
      await Promise.all([
        listVersionOverviews(modelId, db),
        listDatasetOverviews(modelId, db),
        listTrainingRunOverviews({ modelId }, db),
        countFrozenChangesets(modelId, db),
        pendingImageDigests(modelId, db),
        db
          .select({
            id: experiments.id,
            name: experiments.name,
            archivedAt: experiments.archivedAt,
            pinnedVersionId: experiments.pinnedVersionId,
            units: experimentChildCount(experimentUnits),
            observations: experimentChildCount(experimentObservations),
          })
          .from(experiments)
          .where(eq(experiments.modelId, modelId))
          .orderBy(experiments.name),
      ]);
    return {
      ...entry,
      currentVersionId: row.model.currentVersionId,
      pendingAiImages: queue.length,
      activeExperimentsCount: linked.filter((e) => !e.archivedAt).length,
      experiments: linked.map((e) => ({
        ...e,
        archivedAt: e.archivedAt?.toISOString() ?? null,
      })),
      versions,
      datasets,
      runs,
      aiReview: {
        batches,
        pendingImages: queue.length,
        firstPendingImage: queue[0] ?? null,
      },
    };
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

function summary(
  detail: VersionComparisonImages | undefined,
): VersionComparison | null {
  if (!detail) return null;
  const { images: _images, ...comparison } = detail;
  return comparison;
}
