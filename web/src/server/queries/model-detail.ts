import { desc, eq, sql } from "drizzle-orm";

import type {
  MODEL_TABS,
  ModelDetail,
  VersionComparison,
  VersionComparisonImages,
  VersionOverview,
} from "../../domain/models/read-model";
import {
  countFrozenChangesets,
  pendingImageDigests,
} from "../annotations/public";
import { listModelTags, listSampleOverviews } from "../corpus/public";
import { type Executor, operationTime, snapshot } from "../infra/db/client";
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
import { confirmedSampleCounts } from "./list-model-overviews";
import { listTrainingRunOverviews } from "./list-training-run-overviews";
import { trainingReadiness } from "./training-readiness";

export async function modelDetail(
  modelId: string,
  user: string,
  suppliedAt?: Date,
  tab?: (typeof MODEL_TABS)[number],
): Promise<ModelDetail | null> {
  return snapshot(async (db) => {
    const [row] = await db
      .select({
        model: models,
        ...modelRecordCounts(models.id, db),
        ...confirmedSampleCounts,
      })
      .from(models)
      .where(eq(models.id, modelId));
    if (!row) return null;
    const entry = { model: toModel(row.model), records: toModelRecords(row) };
    const withVersions = tab === undefined || tab === "versions";
    const withSamples = tab === undefined || tab === "samples";
    const [versions, samples, tags, runs, batches, queue, linked] =
      await Promise.all([
        listVersionOverviews(modelId, db, withVersions),
        withSamples ? listSampleOverviews(modelId, db) : [],
        tab !== "experiments" ? listModelTags(modelId, db) : [],
        withVersions ? listTrainingRunOverviews({ modelId }, db) : [],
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
    const training = await trainingReadiness(
      modelId,
      user,
      await operationTime(db, suppliedAt),
      db,
    );
    const active = training.active?.state.status;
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
      samples,
      samplesTotal: entry.records.samples,
      tags,
      training,
      confirmed: row.confirmed,
      validation: row.validation,
      activeTraining:
        active === "running" || active === "queued" ? active : null,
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
  compare: boolean,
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
    compare ? findVersionComparisons(modelId, undefined, db) : undefined,
  ]);
  return versions.map(({ version, images }) => ({
    version: toModelVersion(version),
    training: version.trainingRecordId
      ? { runId: version.trainingRecordId, images }
      : null,
    current: version.id === currentVersionId,
    comparison: summary(comparisons?.get(version.id)),
  }));
}

function summary(
  detail: VersionComparisonImages | undefined,
): VersionComparison | null {
  if (!detail) return null;
  const { images: _images, ...comparison } = detail;
  return comparison;
}
