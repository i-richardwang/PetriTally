import { and, eq, isNull, sql } from "drizzle-orm";

import type { ModelOverview } from "../../domain/models/read-model";
import { pendingImageCount } from "../annotations/public";
import { snapshot } from "../infra/db/client";
import { experiments, models } from "../infra/db/schema";
import { modelRecordCounts, toModel, toModelRecords } from "../models/public";

export const confirmedSampleCounts = {
  confirmed: sql<number>`(select count(*)::int from model_samples s join annotations a using(model_id,image_id) where s.model_id=models.id and a.complete)`,
  validation: sql<number>`(select count(*)::int from model_samples s join annotations a using(model_id,image_id) where s.model_id=models.id and s.split='val' and a.complete)`,
};

export function listModelOverviews(): Promise<ModelOverview[]> {
  return snapshot(async (db) => {
    const rows = await db
      .select({
        model: models,
        ...confirmedSampleCounts,
        activeTraining: sql<
          ModelOverview["activeTraining"]
        >`(select status from training_jobs where model_id=models.id and status in ('queued','running') limit 1)`,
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
      confirmed: row.confirmed,
      validation: row.validation,
      activeTraining: row.activeTraining,
      model: toModel(row.model),
      records: toModelRecords(row),
    }));
  });
}
