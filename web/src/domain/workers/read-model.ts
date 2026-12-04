import type { WorkerPresence } from "./presence";
import type { WorkerActivity } from "./schema";

export interface WorkerOverview {
  workerId: string;
  /** Owner account name, or null for a shared worker. */
  ownerName: string | null;
  removable: boolean;
  presence: WorkerPresence;
  lastSeenSeconds: number | null;
  activity: WorkerActivity | null;
}
export interface WorkerPresenceDetail {
  workers: WorkerOverview[];
}

export interface TrainingWorkerOverview {
  workerId: string;
  online: boolean;
  personal: boolean;
}
