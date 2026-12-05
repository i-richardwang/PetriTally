import { and, eq, isNotNull, isNull, not, sql } from "drizzle-orm";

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
    const [version] = await db
      .select({ current: models.currentVersionId, classes: models.classes })
      .from(modelVersions)
      .innerJoin(models, eq(models.id, modelVersions.modelId))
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
            ),
          )
          .orderBy(experiments.name),
        db.$count(
          experiments,
          and(
            eq(experiments.modelId, modelId),
            isNotNull(experiments.pinnedVersionId),
          ),
        ),
      ]);
    return {
      ...(comparisons.get(versionId) ??
        compareVersions(version.classes, version.current, [])),
      impact: { followingExperiments, pinnedExperimentsCount },
    };
  });
}
