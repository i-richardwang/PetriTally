import { eq } from "drizzle-orm";

import type { ExperimentDesign } from "../../domain/experiments/read-model";
import {
  listObservations,
  listTreatments,
  toExperiment,
} from "../experiments/public";
import { effectiveExperimentVersion } from "../inference/public";
import type { Executor } from "../infra/db/client";
import { experiments, models } from "../infra/db/schema";
import { toModel } from "../models/public";

export async function experimentDesign(
  experimentId: string,
  db: Executor,
): Promise<ExperimentDesign | null> {
  const [row] = await db
    .select({
      experiment: experiments,
      model: models,
      effectiveVersionId: effectiveExperimentVersion,
    })
    .from(experiments)
    .innerJoin(models, eq(models.id, experiments.modelId))
    .where(eq(experiments.id, experimentId));
  if (!row) return null;
  const [treatments, observations] = await Promise.all([
    listTreatments(experimentId, db),
    listObservations(experimentId, db),
  ]);
  return {
    experiment: toExperiment(row.experiment),
    model: toModel(row.model),
    defaultVersionId: row.model.currentVersionId,
    effectiveVersionId: row.effectiveVersionId,
    treatments,
    observations,
  };
}
