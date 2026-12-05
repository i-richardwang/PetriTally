import { and, eq, isNull, sql } from "drizzle-orm";

import type { ModelOverview } from "../../domain/models/read-model";
import { pendingImageCount } from "../annotations/public";
import { snapshot } from "../infra/db/client";
import { experiments, models } from "../infra/db/schema";
import { modelRecordCounts, toModel, toModelRecords } from "../models/public";

export function listModelOverviews(): Promise<ModelOverview[]> {
  return snapshot(async (db) => {
    const rows = await db
      .select({
        model: models,
        activeExperimentsCount: db.$count(
          experiments,
          and(
            eq(experiments.modelId, sql`models.id`),
            isNull(experiments.archivedAt),
          ),
        ),
        pendingAiImages: pendingImageCount(sql`models.id`, db),
        ...modelRecordCounts(models.id, db),
      })
      .from(models)
      .orderBy(models.id);
    return rows.map((row) => ({
      currentVersionId: row.model.currentVersionId,
      activeExperimentsCount: row.activeExperimentsCount,
      pendingAiImages: row.pendingAiImages,
      model: toModel(row.model),
      records: toModelRecords(row),
    }));
  });
}
