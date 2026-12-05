import { asc, inArray } from "drizzle-orm";

import { atImageObservation } from "../experiments/public";
import type { Executor } from "../infra/db/client";
import {
  experimentObservationImages,
  experimentObservations,
  modelSamples,
} from "../infra/db/schema";

export async function imageFilenames(
  digests: string[],
  db: Executor,
): Promise<Map<string, string>> {
  if (digests.length === 0) return new Map();
  const [experimentRows, sampleRows] = await Promise.all([
    db
      .select({
        imageId: experimentObservationImages.imageId,
        filename: experimentObservationImages.filename,
      })
      .from(experimentObservationImages)
      .innerJoin(experimentObservations, atImageObservation())
      .where(inArray(experimentObservationImages.imageId, digests))
      .orderBy(
        asc(experimentObservations.observedOn),
        asc(experimentObservations.createdAt),
        asc(experimentObservationImages.experimentId),
        asc(experimentObservationImages.id),
      ),
    db
      .select({
        imageId: modelSamples.imageId,
        filename: modelSamples.filename,
      })
      .from(modelSamples)
      .where(inArray(modelSamples.imageId, digests))
      .orderBy(asc(modelSamples.addedAt), asc(modelSamples.modelId)),
  ]);
  const names = new Map<string, string>();
  for (const row of [...experimentRows, ...sampleRows]) {
    if (!names.has(row.imageId)) names.set(row.imageId, row.filename);
  }
  return names;
}
