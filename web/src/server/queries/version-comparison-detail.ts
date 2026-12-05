import { and, eq, isNotNull, isNull, not, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { compareVersions } from "../../domain/models/comparison";
import type { VersionComparisonDetail } from "../../domain/models/read-model";
import { snapshot } from "../infra/db/client";
import {
  experimentObservationImages,
  experiments,
  models,
  modelVersions,
} from "../infra/db/schema";
import { hasConfirmedAnnotation } from "../readings/public";
import { findVersionComparisons } from "./find-version-comparisons";

export async function versionComparisonDetail(
  modelId: string,
  versionId: string,
): Promise<VersionComparisonDetail | null> {
  return snapshot(async (db) => {
    const current = alias(modelVersions, "current_version");
    const missingDigests = (
      source: typeof modelVersions.source | typeof current.source,
    ) =>
      sql`(${source}->>'kind' = 'import' and ${source}->'provenance'->'dataset'->'trainDigests' is null)`;
    const [version] = await db
      .select({
        current: models.currentVersionId,
        classes: models.classes,
        unknownTrainingOverlap: sql<boolean>`coalesce(${missingDigests(modelVersions.source)} or ${missingDigests(current.source)}, false)`,
      })
      .from(modelVersions)
      .innerJoin(models, eq(models.id, modelVersions.modelId))
      .leftJoin(current, eq(current.id, models.currentVersionId))
      .where(
        and(
          eq(modelVersions.modelId, modelId),
          eq(modelVersions.id, versionId),
        ),
      );
    if (!version || version.current === versionId) return null;
    const [comparisons, followingExperiments, pinnedExperimentsCount] =
      await Promise.all([
        findVersionComparisons(modelId, versionId, db),
        db
          .select({
            id: experiments.id,
            name: experiments.name,
            unconfirmedPhotos: db.$count(
              experimentObservationImages,
              and(
                eq(
                  experimentObservationImages.experimentId,
                  sql`experiments.id`,
                ),
                not(
                  hasConfirmedAnnotation(
                    experimentObservationImages.imageId,
                    sql`experiments.model_id`,
                  ),
                ),
              ),
            ),
          })
          .from(experiments)
          .where(
            and(
              eq(experiments.modelId, modelId),
              isNull(experiments.pinnedVersionId),
              isNull(experiments.archivedAt),
            ),
          )
          .orderBy(experiments.name),
        db.$count(
          experiments,
          and(
            eq(experiments.modelId, modelId),
            or(
              isNotNull(experiments.pinnedVersionId),
              isNotNull(experiments.archivedAt),
            ),
          ),
        ),
      ]);
    return {
      ...(comparisons.get(versionId) ??
        compareVersions(version.classes, version.current, [])),
      unknownTrainingOverlap: version.unknownTrainingOverlap,
      impact: { followingExperiments, pinnedExperimentsCount },
    };
  });
}
