import {
  and,
  count,
  countDistinct,
  eq,
  gte,
  inArray,
  isNull,
  notExists,
  or,
} from "drizzle-orm";

import { ACTIVE_TRAINING_RUN_STATUSES } from "../../domain/training/schema";
import { WORKER_ONLINE_SECONDS } from "../../domain/workers/presence";
import { pendingImageCount } from "../annotations/public";
import { operationTime, snapshot } from "../infra/db/client";
import {
  experimentObservationImages,
  photoBatches,
  photoBatchPhotos,
  trainingJobs,
  workerSessions,
  workers,
} from "../infra/db/schema";

export function workbenchStatus(user: string) {
  return snapshot(async (db) => {
    const at = await operationTime(db);
    const [[online], activeTrainingRuns, pendingAiImages, [photos]] =
      await Promise.all([
        db
          .select({ n: count() })
          .from(workers)
          .innerJoin(workerSessions, eq(workerSessions.workerId, workers.id))
          .where(
            and(
              or(isNull(workers.ownerId), eq(workers.ownerId, user)),
              gte(
                workerSessions.lastSeenAt,
                new Date(at.getTime() - WORKER_ONLINE_SECONDS * 1000),
              ),
            ),
          ),
        db.$count(
          trainingJobs,
          inArray(trainingJobs.status, [...ACTIVE_TRAINING_RUN_STATUSES]),
        ),
        pendingImageCount(undefined, db),
        db
          .select({ n: countDistinct(photoBatchPhotos.imageId) })
          .from(photoBatchPhotos)
          .innerJoin(
            photoBatches,
            eq(photoBatches.id, photoBatchPhotos.batchId),
          )
          .where(
            and(
              eq(photoBatches.ownerId, user),
              notExists(
                db
                  .select({ id: experimentObservationImages.imageId })
                  .from(experimentObservationImages)
                  .where(
                    eq(
                      experimentObservationImages.imageId,
                      photoBatchPhotos.imageId,
                    ),
                  ),
              ),
            ),
          ),
      ]);
    return {
      onlineWorkers: online!.n,
      activeTrainingRuns,
      pendingAiImages,
      unplacedPhotos: photos!.n,
    };
  });
}
