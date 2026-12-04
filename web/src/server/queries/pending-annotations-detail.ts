import { and, eq, isNotNull, not, or, sql } from "drizzle-orm";

import type {
  PendingAnnotationOverview,
  PendingAnnotationsDetail,
} from "../../domain/annotation/read-model";
import { atImageObservation } from "../experiments/public";
import { snapshot } from "../infra/db/client";
import {
  datasetImages,
  datasets,
  experimentObservationImages,
  experimentObservations,
  models,
} from "../infra/db/schema";
import { imageReadings, type JoinedReadings } from "../readings/public";

const PENDING_ANNOTATIONS_LIST_LIMIT = 100;

function awaiting(readings: JoinedReadings) {
  return or(
    isNotNull(readings.progress),
    and(
      sql`${models.annotation}->>'instructions' <> ''`,
      not(readings.complete),
      not(readings.hasPendingAi),
    ),
  );
}

export async function pendingAnnotationsDetail(
  modelId?: string,
): Promise<PendingAnnotationsDetail> {
  return snapshot(async (db) => {
    const datasetReadings = imageReadings({
      imageId: datasetImages.imageId,
      modelId: datasets.modelId,
    });
    const observationReadings = imageReadings({
      imageId: experimentObservationImages.imageId,
      modelId: experimentObservations.modelId,
    });
    const [inDatasets, inExperiments] = await Promise.all([
      datasetReadings
        .join(
          db
            .select({
              digest: datasetImages.imageId,
              modelId: datasets.modelId,
              filename: datasetImages.filename,
              progress: datasetReadings.progress,
            })
            .from(datasetImages)
            .innerJoin(datasets, eq(datasets.id, datasetImages.datasetId))
            .innerJoin(models, eq(models.id, datasets.modelId))
            .$dynamic(),
        )
        .where(
          and(
            awaiting(datasetReadings),
            modelId ? eq(datasets.modelId, modelId) : undefined,
          ),
        ),
      observationReadings
        .join(
          db
            .select({
              digest: experimentObservationImages.imageId,
              modelId: experimentObservations.modelId,
              filename: experimentObservationImages.filename,
              progress: observationReadings.progress,
            })
            .from(experimentObservationImages)
            .innerJoin(experimentObservations, atImageObservation())
            .innerJoin(models, eq(models.id, experimentObservations.modelId))
            .$dynamic(),
        )
        .where(
          and(
            awaiting(observationReadings),
            modelId ? eq(experimentObservations.modelId, modelId) : undefined,
          ),
        ),
    ]);
    const pending = new Map<string, PendingAnnotationOverview>();
    for (const row of [...inDatasets, ...inExperiments]) {
      const key = `${row.digest}/${row.modelId}`;
      if (!pending.has(key))
        pending.set(key, {
          ref: { digest: row.digest, modelId: row.modelId },
          filename: row.filename,
          progress: row.progress,
        });
    }
    const images = [...pending.values()].sort(
      (a, b) =>
        Number(b.progress !== null) - Number(a.progress !== null) ||
        a.ref.modelId.localeCompare(b.ref.modelId) ||
        a.filename.localeCompare(b.filename) ||
        a.ref.digest.localeCompare(b.ref.digest),
    );
    return {
      total: images.length,
      images: images.slice(0, PENDING_ANNOTATIONS_LIST_LIMIT),
    };
  });
}
