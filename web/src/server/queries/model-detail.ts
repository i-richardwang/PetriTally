import { and, desc, eq, isNull } from "drizzle-orm";

import type {
  ModelDetail,
  ModelTab,
  VersionComparison,
  VersionComparisonImages,
  VersionOverview,
} from "../../domain/models/read-model";
import {
  countFrozenChangesets,
  pendingImageDigests,
} from "../annotations/public";
import { listModelTags, listSampleOverviews } from "../corpus/public";
import { effectiveExperimentVersion } from "../inference/public";
import { type Executor, operationTime, snapshot } from "../infra/db/client";
import {
  experimentObservations,
  experiments,
  experimentUnits,
  models,
  modelVersions,
} from "../infra/db/schema";
import {
  modelRecordCounts,
  toModel,
  toModelRecords,
  toModelVersion,
} from "../models/public";
import { findVersionComparisons } from "./find-version-comparisons";
import { experimentChildCount } from "./list-experiment-overviews";
import { confirmedSampleCounts } from "./list-model-overviews";
import { listTrainingRunOverviews } from "./list-training-run-overviews";
import { reviewedSinceLastRun, trainingReadiness } from "./training-readiness";

export function modelDetail(
  modelId: string,
  user: string,
  suppliedAt?: Date,
  tab?: "versions",
): Promise<Extract<ModelDetail, { tab: "versions" }> | null>;
export function modelDetail<T extends ModelTab>(
  modelId: string,
  user: string,
  suppliedAt: Date | undefined,
  tab: T,
): Promise<Extract<ModelDetail, { tab: T }> | null>;
export async function modelDetail(
  modelId: string,
  user: string,
  suppliedAt?: Date,
  tab: ModelTab = "versions",
): Promise<ModelDetail | null> {
  return snapshot(async (db) => {
    const [row] = await db
      .select({ model: models, ...modelRecordCounts(models.id, db) })
      .from(models)
      .where(eq(models.id, modelId));
    if (!row) return null;
    const header = {
      model: toModel(row.model),
      records: toModelRecords(row),
      batches: await countFrozenChangesets(modelId, db),
    };
    const experimentScope = eq(experiments.modelId, modelId);
    if (tab === "experiments") {
      const linked = await db
        .select({
          id: experiments.id,
          name: experiments.name,
          archivedAt: experiments.archivedAt,
          pinnedVersionId: experiments.pinnedVersionId,
          effectiveVersionId: effectiveExperimentVersion,
          units: experimentChildCount(experimentUnits),
          observations: experimentChildCount(experimentObservations),
        })
        .from(experiments)
        .innerJoin(models, eq(models.id, experiments.modelId))
        .where(experimentScope)
        .orderBy(experiments.name);
      return {
        ...header,
        tab,
        experiments: linked.map((e) => ({
          ...e,
          archivedAt: e.archivedAt?.toISOString() ?? null,
        })),
      };
    }
    const [[counts], tags] = await Promise.all([
      confirmedSampleCounts(modelId, db),
      listModelTags(modelId, db),
    ]);
    if (tab === "samples") {
      const [samples, linked, newlyConfirmed] = await Promise.all([
        listSampleOverviews(modelId, db),
        db
          .select({ id: experiments.id, name: experiments.name })
          .from(experiments)
          .where(experimentScope)
          .orderBy(experiments.name),
        reviewedSinceLastRun(modelId, db),
      ]);
      return {
        ...header,
        tab,
        ...counts!,
        currentVersionId: row.model.currentVersionId,
        tags,
        samples,
        experiments: linked,
        reviewedSinceLastRun: newlyConfirmed,
      };
    }
    const [versions, runs, queue, activeExperimentsCount, training] =
      await Promise.all([
        listVersionOverviews(modelId, row.model.currentVersionId, db),
        listTrainingRunOverviews({ modelId }, db),
        pendingImageDigests(modelId, db),
        db.$count(
          experiments,
          and(experimentScope, isNull(experiments.archivedAt)),
        ),
        trainingReadiness(
          modelId,
          user,
          await operationTime(db, suppliedAt),
          db,
        ),
      ]);
    return {
      ...header,
      tab,
      versions,
      tags,
      runs,
      training,
      confirmed: counts!.confirmed,
      activeExperimentsCount,
      aiReview: {
        pendingImages: queue.length,
        firstPendingImage: queue[0] ?? null,
      },
    };
  });
}
async function listVersionOverviews(
  modelId: string,
  currentVersionId: string | null,
  db: Executor,
): Promise<VersionOverview[]> {
  const [versions, comparisons] = await Promise.all([
    db
      .select()
      .from(modelVersions)
      .where(eq(modelVersions.modelId, modelId))
      .orderBy(desc(modelVersions.createdAt), desc(modelVersions.id)),
    findVersionComparisons(modelId, undefined, db),
  ]);
  return versions.map((version) => ({
    version: toModelVersion(version),
    trainingRunId: version.trainingRecordId,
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
