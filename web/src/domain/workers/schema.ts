import { z } from "zod";

import { isAdmin, type WorkbenchUser } from "../auth/schema";
import { resourceIdSchema } from "../identifiers/schema";
import { runtimeDescriptorSchema } from "../inference/schema";
import { timestampSchema } from "../time";

const runtimesSchema = z
  .array(runtimeDescriptorSchema)
  .min(1)
  .refine(
    (runtimes) =>
      new Set(runtimes.map((runtime) => runtime.adapter)).size ===
      runtimes.length,
    "each adapter appears once",
  );

/** Worker identity is derived from the auth token, not from the request payload. */
export const workerSessionSchema = z.strictObject({
  sessionId: resourceIdSchema,
});

export const attemptClaimSchema = workerSessionSchema.extend({
  attempt: z.number().int().positive(),
});
type AttemptClaim = z.infer<typeof attemptClaimSchema>;
export type AttemptOwner = WorkerIdentity & AttemptClaim;

export const workerReportSchema = workerSessionSchema.extend({
  startedAt: timestampSchema,
  runtimes: runtimesSchema,
});

export const workerSchema = workerReportSchema.extend({
  workerId: resourceIdSchema,
  lastSeenAt: timestampSchema,
});

export const workerRefSchema = z.strictObject({ workerId: resourceIdSchema });

/** Personal workers run inference for all users but only accept training runs from their owner. */
export const workerEnrollmentRequestSchema = workerRefSchema.extend({
  personal: z.boolean(),
});

export interface WorkerOwner {
  id: string;
  name: string;
}

/** `owner` is null for shared workers. */
export interface WorkerOwnership {
  workerId: string;
  owner: WorkerOwner | null;
}

export type WorkerActivity =
  | { kind: "inference"; subject: { digest: string; filename: string | null } }
  | {
      kind: "training";
      subject: { runId: string; modelId: string; datasetName: string };
    };

export interface WorkerIdentity {
  workerId: string;
  sessionId: string;
}
type WorkerReport = z.infer<typeof workerReportSchema>;
export type WorkerHeartbeat = WorkerReport & { workerId: string };
export type Worker = z.infer<typeof workerSchema>;

/** Returned once at enrollment; `token` cannot be retrieved again. */
export interface EnrolledWorker {
  workerId: string;
  token: string;
}

export function takesTrainingFrom(owner: string | null, user: string): boolean {
  return owner === null || owner === user;
}

export function removesWorker(
  user: Pick<WorkbenchUser, "id" | "role">,
  owner: string | null,
): boolean {
  return isAdmin(user) || owner === user.id;
}

export function canTrain(worker: Pick<Worker, "runtimes">): boolean {
  return worker.runtimes.some((runtime) => runtime.adapter === "ultralytics");
}
