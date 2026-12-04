import { eq, sql } from "drizzle-orm";

import { TrainingRunConflictError } from "../../domain/training/errors";
import { WorkerOwnerConflictError } from "../../domain/workers/errors";
import { canTrain, takesTrainingFrom } from "../../domain/workers/schema";
import type { Executor } from "../infra/db/client";
import { trainingJobs, workerSessions, workers } from "../infra/db/schema";

export async function validateTrainingTarget(
  targetWorkerId: string | null,
  user: string,
  db: Executor,
) {
  if (targetWorkerId === null) return;
  const [worker] = await db
    .select({ ownerId: workers.ownerId, runtimes: workerSessions.runtimes })
    .from(workers)
    .leftJoin(workerSessions, eq(workerSessions.workerId, workers.id))
    .where(eq(workers.id, targetWorkerId));
  if (!worker)
    throw new TrainingRunConflictError(`Unknown worker: ${targetWorkerId}`);
  if (!takesTrainingFrom(worker.ownerId, user))
    throw new WorkerOwnerConflictError(
      `Worker ${targetWorkerId} takes training only from the account it belongs to`,
    );
  if (worker.runtimes && !canTrain({ runtimes: worker.runtimes }))
    throw new TrainingRunConflictError(`Worker ${targetWorkerId} cannot train`);
}

// Match target worker only while it still accepts runs from the sender (prevents name reuse across owners).
export function sentToWorker(workerId: string) {
  return sql<boolean>`exists (
    select 1 from ${workers}
    where ${workers.id} = ${workerId}
      and case
        when ${trainingJobs.targetWorkerId} is null
          then ${workers.ownerId} is null
        else ${trainingJobs.targetWorkerId} = ${workerId}
          and (
            ${workers.ownerId} is null
            or ${workers.ownerId} = ${trainingJobs.senderId}
          )
      end
  )`;
}
