import { and, eq, type SQLWrapper, sql } from "drizzle-orm";

import type { ModelOverview } from "../../domain/models/read-model";
import { pendingImageCount } from "../annotations/public";
import { type Executor, snapshot } from "../infra/db/client";
import { annotations, modelSamples, models } from "../infra/db/schema";
import { modelRecordCounts, toModel, toModelRecords } from "../models/public";

export function confirmedSampleCounts(
  model: SQLWrapper | string,
  db: Executor,
) {
  return db
    .select({
      confirmed: sql<number>`count(*)::int`.as("confirmed"),
      confirmedTrain:
        sql<number>`(count(*) filter(where ${modelSamples.split}='train'))::int`.as(
          "confirmed_train",
        ),
      validation:
        sql<number>`(count(*) filter(where ${modelSamples.split}='val'))::int`.as(
          "validation",
        ),
    })
    .from(modelSamples)
    .innerJoin(
      annotations,
      and(
        eq(annotations.modelId, modelSamples.modelId),
        eq(annotations.imageId, modelSamples.imageId),
      ),
    )
    .where(
      and(eq(modelSamples.modelId, model), eq(annotations.complete, true)),
    );
}

export function listModelOverviews(): Promise<ModelOverview[]> {
  return snapshot(async (db) => {
    const counts = confirmedSampleCounts(models.id, db).as("sample_counts");
    const rows = await db
      .select({
        model: models,
        confirmed: counts.confirmed,
        validation: counts.validation,
        activeTraining: sql<
          ModelOverview["activeTraining"]
        >`(select status from training_jobs where model_id=models.id and status in ('queued','running') limit 1)`,
        pendingAiImages: pendingImageCount(sql`models.id`, db),
        ...modelRecordCounts(models.id, db),
      })
      .from(models)
      .innerJoinLateral(counts, sql`true`)
      .orderBy(models.id);
    return rows.map((row) => ({
      currentVersionId: row.model.currentVersionId,
      pendingAiImages: row.pendingAiImages,
      confirmed: row.confirmed,
      validation: row.validation,
      activeTraining: row.activeTraining,
      model: toModel(row.model),
      records: toModelRecords(row),
    }));
  });
}
