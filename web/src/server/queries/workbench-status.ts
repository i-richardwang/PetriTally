import { and, count, eq, gte, inArray, isNull, or } from "drizzle-orm";

import { ACTIVE_TRAINING_RUN_STATUSES } from "../../domain/training/schema";
import { WORKER_ONLINE_SECONDS } from "../../domain/workers/presence";
import { pendingImageCount } from "../annotations/public";
import { operationTime, snapshot } from "../infra/db/client";
import {
  photoInbox,
  trainingJobs,
  workerSessions,
  workers,
} from "../infra/db/schema";

export function workbenchStatus(user: string) {
  return snapshot(async (db) => {
    const at = await operationTime(db);
    const [[online], activeTrainingRuns, pendingAiImages, photos] =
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
        db.$count(photoInbox, eq(photoInbox.ownerId, user)),
      ]);
    return {
      onlineWorkers: online!.n,
      activeTrainingRuns,
      pendingAiImages,
      unplacedPhotos: photos,
    };
  });
}
