import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, gt, inArray, not, or } from "drizzle-orm";

import type { Overlay } from "../../domain/annotation/changesets";
import { DatasetNotFoundError } from "../../domain/datasets/errors";
import {
  TrainingRunConflictError,
  TrainingRunNotFoundError,
} from "../../domain/training/errors";
import {
  ACTIVE_TRAINING_RUN_STATUSES,
  type TrainingEpochReport,
  type TrainingPhase,
  type TrainingRecipe,
  type TrainingRun,
  trainingRunId,
} from "../../domain/training/schema";
import {
  type AttemptOwner,
  canTrain,
  type WorkerIdentity,
} from "../../domain/workers/schema";
import { readDataset } from "../datasets/public";
import {
  type Executor,
  operationTime,
  single,
  transaction,
} from "../infra/db/client";
import {
  datasetSnapshots,
  inferenceAttempts,
  trainingAttempts,
  trainingJobs,
  trainingRecords,
} from "../infra/db/schema";
import { leaseIsHeld, lockWorkerSession } from "../workers/public";
import { finishAttempt } from "./attempts";
import { latestTrainingEpoch, saveTrainingEpochs } from "./epochs";
import {
  jobFields,
  jobRecord,
  selectTrainingJob,
  toTrainingRun,
} from "./records";
import { ownershipConflict, requireTrainingRun } from "./runs-access";
import { createDatasetSnapshot } from "./snapshots";
import { sentToWorker, validateTrainingTarget } from "./targets";

const MESSAGE_LIMIT = 2000;
const LEASE_MILLISECONDS = 5 * 60 * 1000;
const PHASE_PROGRESS: Record<TrainingPhase, number> = {
  preparing: 0,
  training: 0.05,
  validating: 0.9,
};
const TRAINING_PROGRESS_RANGE =
  PHASE_PROGRESS.validating - PHASE_PROGRESS.training;
const NEXT_PHASE: Record<TrainingPhase, TrainingPhase | null> = {
  preparing: "training",
  training: "validating",
  validating: null,
};

type Row = typeof trainingJobs.$inferSelect;

/** Every state column, so a transition never leaves stale values behind. */
function stateColumns(
  state: TrainingRun["state"],
): Pick<
  Row,
  | "status"
  | "workerId"
  | "sessionId"
  | "leaseExpiresAt"
  | "phase"
  | "progress"
  | "error"
  | "modelVersionId"
> {
  const cleared = {
    workerId: null,
    sessionId: null,
    leaseExpiresAt: null,
    phase: null,
    progress: null,
    error: null,
    modelVersionId: null,
  };
  switch (state.status) {
    case "paused":
    case "cancelled":
    case "queued":
      return { ...cleared, status: state.status };
    case "running":
      return {
        ...cleared,
        status: state.status,
        workerId: state.workerId,
        sessionId: state.sessionId,
        leaseExpiresAt: new Date(state.leaseExpiresAt),
        phase: state.phase,
        progress: state.progress,
      };
    case "succeeded":
      return {
        ...cleared,
        status: state.status,
        modelVersionId: state.modelVersionId,
      };
    case "failed":
      return { ...cleared, status: state.status, error: state.error };
  }
}

export async function transitionTrainingRun(
  runId: string,
  state: TrainingRun["state"],
  at: Date,
  db: Executor,
): Promise<TrainingRun> {
  const row = single(
    await db
      .update(trainingJobs)
      .set({
        ...stateColumns(state),
        ...(state.status === "cancelled" || state.status === "succeeded"
          ? { checkpoint: null }
          : {}),
      })
      .from(trainingRecords)
      .where(and(eq(trainingJobs.id, runId), jobRecord))
      .returning(jobFields),
    "training_jobs",
  );
  const run = toTrainingRun(row);
  if (state.status !== "running" && state.status !== "queued") {
    await finishAttempt(
      run,
      state.status,
      state.status === "failed" ? state.error : null,
      at,
      db,
    );
  }
  return run;
}

function ownedBy(owner: AttemptOwner, at: Date) {
  return and(
    eq(trainingJobs.status, "running"),
    eq(trainingJobs.workerId, owner.workerId),
    eq(trainingJobs.sessionId, owner.sessionId),
    eq(trainingJobs.attempt, owner.attempt),
    leaseIsHeld(trainingJobs, at),
  );
}

/** The update itself fences writes from expired or replaced owners. */
async function fencedUpdate(
  runId: string,
  owner: AttemptOwner,
  set: Partial<typeof trainingJobs.$inferInsert>,
  at: Date,
  db: Executor,
): Promise<TrainingRun> {
  const [row] = await db
    .update(trainingJobs)
    .set(set)
    .from(trainingRecords)
    .where(and(jobRecord, eq(trainingJobs.id, runId), ownedBy(owner, at)))
    .returning(jobFields);
  if (!row) {
    await requireTrainingRun(runId, db);
    throw ownershipConflict(runId, owner);
  }
  return toTrainingRun(row);
}

function leaseUntil(at: Date): Date {
  return new Date(at.getTime() + LEASE_MILLISECONDS);
}

/**
 * Whether a run's worker still holds it at `at`, judged as a claim judges
 * it; a run nobody runs is held by no one.
 */
export async function trainingLeaseIsHeld(
  runId: string,
  at: Date,
  db: Executor,
): Promise<boolean> {
  const [row] = await db
    .select({ held: leaseIsHeld(trainingJobs, at) })
    .from(trainingJobs)
    .where(eq(trainingJobs.id, runId));
  return row?.held === true;
}

export async function latestTrainingRun(
  datasetId: string,
  db: Executor,
): Promise<TrainingRun | null> {
  const [row] = await selectTrainingJob(db)
    .innerJoin(
      datasetSnapshots,
      eq(datasetSnapshots.id, trainingJobs.datasetSnapshotId),
    )
    .where(eq(datasetSnapshots.datasetId, datasetId))
    .orderBy(desc(trainingRecords.createdAt), desc(trainingJobs.id))
    .limit(1);
  return row ? toTrainingRun(row) : null;
}

export async function activeTrainingRun(
  modelId: string,
  db: Executor,
): Promise<TrainingRun | null> {
  const [row] = await selectTrainingJob(db).where(
    and(
      eq(trainingJobs.modelId, modelId),
      inArray(trainingJobs.status, [...ACTIVE_TRAINING_RUN_STATUSES]),
    ),
  );
  return row ? toTrainingRun(row) : null;
}

/**
 * Freezes the dataset into a snapshot and queues one run of the recipe, for
 * any shared worker or for the worker named, as sent by the user.
 */
export async function createTrainingRun(
  datasetId: string,
  recipe: TrainingRecipe,
  targetWorkerId: string | null,
  user: string,
  overlay?: Overlay,
): Promise<TrainingRun> {
  return transaction(async (db) => {
    await validateTrainingTarget(targetWorkerId, user, db);
    const dataset = await readDataset(datasetId, db);
    if (!dataset)
      throw new DatasetNotFoundError(`Unknown dataset: ${datasetId}`);
    const active = await activeTrainingRun(dataset.modelId, db);
    if (active) {
      throw new TrainingRunConflictError(
        `Training run ${active.id} is still active for ${dataset.modelId}`,
      );
    }
    const at = await operationTime(db);
    const snapshot = await createDatasetSnapshot(datasetId, at, db, overlay);
    const runId = trainingRunId(randomUUID());
    await db.insert(trainingRecords).values({
      id: runId,
      modelId: snapshot.modelId,
      createdAt: at,
      recipe,
      datasetSnapshotId: snapshot.id,
    });
    const row = single(
      await db
        .insert(trainingJobs)
        .values({
          id: runId,
          modelId: snapshot.modelId,
          overlay,
          datasetSnapshotId: snapshot.id,
          attempt: 0,
          targetWorkerId,
          senderId: user,
          ...stateColumns({ status: "queued" }),
        })
        .returning(),
      "training_jobs",
    );
    return toTrainingRun({ ...row, createdAt: at, recipe });
  });
}

/**
 * Leases the oldest claimable run to a worker session. A live session gets its
 * run back idempotently; a run whose lease no longer holds starts a fresh
 * attempt under whichever session claims it first. A worker claims only the
 * runs sent to it.
 */
export async function claimTrainingRun(
  owner: WorkerIdentity,
  suppliedAt?: Date,
): Promise<TrainingRun | null> {
  return transaction(async (db) => {
    const worker = await lockWorkerSession(owner, db);
    const at = await operationTime(db, suppliedAt);
    if (!canTrain(worker)) return null;
    const [inference] = await db
      .select({ attempt: inferenceAttempts.attempt })
      .from(inferenceAttempts)
      .where(
        and(
          eq(inferenceAttempts.workerId, owner.workerId),
          eq(inferenceAttempts.status, "running"),
          gt(inferenceAttempts.deadlineAt, at),
          leaseIsHeld(inferenceAttempts, at),
        ),
      )
      .limit(1);
    if (inference) return null;
    const [owned] = await selectTrainingJob(db).where(
      and(
        eq(trainingJobs.status, "running"),
        eq(trainingJobs.workerId, owner.workerId),
        eq(trainingJobs.sessionId, owner.sessionId),
        leaseIsHeld(trainingJobs, at),
      ),
    );
    if (owned) return toTrainingRun(owned);
    const [candidate] = await selectTrainingJob(db)
      .where(
        and(
          sentToWorker(owner.workerId),
          or(
            eq(trainingJobs.status, "queued"),
            and(
              eq(trainingJobs.status, "running"),
              not(leaseIsHeld(trainingJobs, at)),
            ),
          ),
        ),
      )
      .orderBy(asc(trainingRecords.createdAt), asc(trainingJobs.id))
      .limit(1)
      .for("update", { of: trainingJobs, skipLocked: true });
    if (!candidate) return null;
    if (candidate.status === "running")
      await finishAttempt(toTrainingRun(candidate), "expired", null, at, db);
    await db.insert(trainingAttempts).values({
      runId: candidate.id,
      attempt: candidate.attempt + 1,
      workerId: owner.workerId,
      startedAt: at,
    });
    const row = single(
      await db
        .update(trainingJobs)
        .set({
          attempt: candidate.attempt + 1,
          targetWorkerId: owner.workerId,
          lastProgressAt: at,
          ...stateColumns({
            status: "running",
            workerId: owner.workerId,
            sessionId: owner.sessionId,
            leaseExpiresAt: leaseUntil(at).toISOString(),
            phase: "preparing",
            progress: 0,
          }),
        })
        .where(eq(trainingJobs.id, candidate.id))
        .returning(),
      "training_jobs",
    );
    return toTrainingRun({
      ...row,
      createdAt: candidate.createdAt,
      recipe: candidate.recipe,
    });
  });
}

export async function lockTrainingRun(
  runId: string,
  db: Executor,
): Promise<TrainingRun> {
  const [row] = await selectTrainingJob(db)
    .where(eq(trainingJobs.id, runId))
    .for("update", { of: trainingJobs });
  if (!row)
    throw new TrainingRunNotFoundError(`Unknown training run: ${runId}`);
  return toTrainingRun(row);
}

/** Renew ownership without changing the run's phase or business progress. */
export async function renewTrainingRun(
  runId: string,
  owner: AttemptOwner,
  suppliedAt?: Date,
): Promise<TrainingRun> {
  return transaction(async (db) => {
    const at = await operationTime(db, suppliedAt);
    return fencedUpdate(
      runId,
      owner,
      { leaseExpiresAt: leaseUntil(at) },
      at,
      db,
    );
  });
}

/** Advance through the ordered execution phases; retries are idempotent. */
export async function enterTrainingPhase(
  runId: string,
  phase: TrainingPhase,
  owner: AttemptOwner,
  suppliedAt?: Date,
): Promise<TrainingRun> {
  return transaction(async (db) => {
    const current = await lockTrainingRun(runId, db);
    const at = await operationTime(db, suppliedAt);
    if (current.state.status !== "running")
      throw ownershipConflict(runId, owner);
    if (
      phase !== current.state.phase &&
      phase !== NEXT_PHASE[current.state.phase]
    ) {
      throw new TrainingRunConflictError(
        `Training run ${runId} cannot move from ${current.state.phase} to ${phase}`,
      );
    }

    return fencedUpdate(
      runId,
      owner,
      {
        ...stateColumns({
          status: "running",
          workerId: owner.workerId,
          sessionId: owner.sessionId,
          leaseExpiresAt: leaseUntil(at).toISOString(),
          phase,
          progress: Math.max(current.state.progress, PHASE_PROGRESS[phase]),
        }),
        ...(phase !== current.state.phase ? { lastProgressAt: at } : {}),
      },
      at,
      db,
    );
  });
}

/**
 * Records one finished epoch and carries the run's progress with it. A repeated
 * identical report is idempotent; conflicting observations roll back.
 */
export async function recordTrainingEpoch(
  runId: string,
  report: TrainingEpochReport,
  owner: AttemptOwner,
  suppliedAt?: Date,
): Promise<TrainingRun> {
  return transaction(async (db) => {
    const current = await lockTrainingRun(runId, db);
    const at = await operationTime(db, suppliedAt);
    if (current.state.status !== "running")
      throw ownershipConflict(runId, owner);
    if (current.state.phase !== "training") {
      throw new TrainingRunConflictError(
        `Training run ${runId} cannot record epochs while ${current.state.phase}`,
      );
    }
    const total = current.recipe.parameters.epochs;
    if (report.epoch > total) {
      throw new TrainingRunConflictError(
        `Training run ${runId} has ${total} epochs, not ${report.epoch}`,
      );
    }
    const previous = await latestTrainingEpoch(runId, owner.attempt, db);
    const advanced = previous === null || report.epoch > previous;
    await saveTrainingEpochs(runId, current.attempt, [report], at, db);
    return fencedUpdate(
      runId,
      owner,
      {
        ...stateColumns({
          status: "running",
          workerId: owner.workerId,
          sessionId: owner.sessionId,
          leaseExpiresAt: leaseUntil(at).toISOString(),
          phase: "training",
          progress: Math.max(
            current.state.progress,
            PHASE_PROGRESS.training +
              TRAINING_PROGRESS_RANGE * (report.epoch / total),
          ),
        }),
        ...(advanced
          ? {
              lastProgressAt: at,
              checkpoint:
                current.checkpoint && report.epoch < current.checkpoint.epoch
                  ? current.checkpoint
                  : {
                      attempt: owner.attempt,
                      epoch: report.epoch,
                      workerId: owner.workerId,
                    },
            }
          : {}),
      },
      at,
      db,
    );
  });
}

export async function failTrainingRun(
  runId: string,
  error: string,
  owner: AttemptOwner,
): Promise<TrainingRun> {
  return transaction(async (db) => {
    const at = await operationTime(db);
    const run = await fencedUpdate(
      runId,
      owner,
      stateColumns({ status: "failed", error: error.slice(0, MESSAGE_LIMIT) }),
      at,
      db,
    );
    await finishAttempt(run, "failed", error.slice(0, MESSAGE_LIMIT), at, db);
    return run;
  });
}
