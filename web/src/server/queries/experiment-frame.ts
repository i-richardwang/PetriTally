import { and, count, eq, lt, or, sql } from "drizzle-orm";

import type {
  ExperimentDesign,
  ExperimentFrame,
} from "../../domain/experiments/read-model";
import { pendingImageStats } from "../annotations/public";
import {
  atImageObservation,
  atImageUnit,
  atUnitTreatment,
  benchExits,
  countUnitsByTreatment,
  UNIT_ORDER,
} from "../experiments/public";
import type { Executor } from "../infra/db/client";
import {
  experimentObservationImages,
  experimentObservations,
  experimentTreatments,
  experimentUnits,
} from "../infra/db/schema";
import { countPhotographs } from "./experiment-records";

export async function experimentFrame(
  design: ExperimentDesign,
  db: Executor,
): Promise<ExperimentFrame> {
  const { experiment, treatments, observations } = design;
  const [sizes, photographs, left, [pending]] = await Promise.all([
    countUnitsByTreatment(experiment.id, db),
    countPhotographs(experiment.id, db),
    countLeftBefore(experiment.id, db),
    pendingExperimentPhotos(experiment, db).limit(1),
  ]);
  const units = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  return {
    experiment,
    model: design.model,
    defaultVersionId: design.defaultVersionId,
    effectiveVersionId: design.effectiveVersionId,
    pendingAiImages: pending?.total ?? 0,
    firstPendingUnit: pending?.unit ?? null,
    firstPendingObservation: pending?.observation ?? null,
    treatments: treatments.map((treatment) => ({
      ...treatment,
      units: sizes.get(treatment.id) ?? 0,
    })),
    observations: observations.map((observation) => {
      const available = units - (left.get(observation.id) ?? 0);
      const taken = photographs.byDay.get(observation.id) ?? 0;
      return {
        ...observation,
        photographed: taken,
        available,
        vacant: available - taken,
      };
    }),
    hasRecords: observations.some((observation) => observation.hasRecords),
    progress: photographs.progress,
  };
}

async function countLeftBefore(
  experimentId: string,
  db: Executor,
): Promise<Map<string, number>> {
  const exits = benchExits(experimentId, db);
  const rows = await db
    .select({ observation: experimentObservations.id, left: count() })
    .from(experimentObservations)
    .innerJoin(exits, lt(exits.leftOn, experimentObservations.observedOn))
    .where(eq(experimentObservations.experimentId, experimentId))
    .groupBy(experimentObservations.id);
  return new Map(rows.map((row) => [row.observation, row.left]));
}

export function pendingExperimentPhotos(
  experiment: ExperimentDesign["experiment"],
  db: Executor,
  currentDigest?: string,
) {
  return db
    .select({
      unit: experimentObservationImages.unitId,
      observation: experimentObservationImages.observationId,
      digest: experimentObservationImages.imageId,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(experimentObservationImages)
    .innerJoin(experimentObservations, atImageObservation())
    .innerJoin(experimentUnits, atImageUnit())
    .innerJoin(experimentTreatments, atUnitTreatment())
    .where(
      and(
        eq(experimentObservationImages.experimentId, experiment.id),
        or(
          pendingImageStats(
            experimentObservationImages.imageId,
            experiment.modelId,
          ).hasPendingAi,
          currentDigest
            ? eq(experimentObservationImages.imageId, currentDigest)
            : undefined,
        ),
      ),
    )
    .orderBy(experimentObservations.observedOn, ...UNIT_ORDER);
}
