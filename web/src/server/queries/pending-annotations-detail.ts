import { and, eq, isNotNull, not, or, sql } from "drizzle-orm";

import type {
  PendingAnnotationOverview,
  PendingAnnotationsDetail,
} from "../../domain/annotation/read-model";
import { snapshot } from "../infra/db/client";
import {
  experimentObservationImages,
  experiments,
  modelSamples,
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
    const corpusReadings = imageReadings({
      imageId: modelSamples.imageId,
      modelId: modelSamples.modelId,
    });
    const observationReadings = imageReadings({
      imageId: experimentObservationImages.imageId,
      modelId: experiments.modelId,
    });
    const [inCorpus, inExperiments] = await Promise.all([
      corpusReadings
        .join(
          db
            .select({
              digest: modelSamples.imageId,
              modelId: modelSamples.modelId,
              filename: modelSamples.filename,
              progress: corpusReadings.progress,
            })
            .from(modelSamples)
            .innerJoin(models, eq(models.id, modelSamples.modelId))
            .$dynamic(),
        )
        .where(
          and(
            awaiting(corpusReadings),
            modelId ? eq(modelSamples.modelId, modelId) : undefined,
          ),
        ),
      observationReadings
        .join(
          db
            .select({
              digest: experimentObservationImages.imageId,
              modelId: experiments.modelId,
              filename: experimentObservationImages.filename,
              progress: observationReadings.progress,
            })
            .from(experimentObservationImages)
            .innerJoin(
              experiments,
              eq(experiments.id, experimentObservationImages.experimentId),
            )
            .innerJoin(models, eq(models.id, experiments.modelId))
            .$dynamic(),
        )
        .where(
          and(
            awaiting(observationReadings),
            modelId ? eq(experiments.modelId, modelId) : undefined,
          ),
        ),
    ]);
    const pending = new Map<string, PendingAnnotationOverview>();
    for (const row of [...inCorpus, ...inExperiments]) {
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
