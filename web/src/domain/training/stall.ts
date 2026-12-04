import type { TrainingRun } from "./schema";

export const TRAINING_STALL_MINUTES = 15;

export type TrainingRunStall = "worker-lost" | "no-progress";

/** `leaseHeld` must reflect both an unexpired lease and a current worker session. */
export function trainingRunStall(
  run: Pick<TrainingRun, "state" | "lastProgressAt">,
  { at, leaseHeld }: { at: Date; leaseHeld: boolean },
): TrainingRunStall | null {
  if (run.state.status !== "running") return null;
  if (!leaseHeld) return "worker-lost";
  if (
    run.lastProgressAt !== null &&
    at.getTime() - Date.parse(run.lastProgressAt) >
      TRAINING_STALL_MINUTES * 60_000
  )
    return "no-progress";
  return null;
}
