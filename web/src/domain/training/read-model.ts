import type { Dataset, NamedDataset } from "../datasets/schema";
import type { Model } from "../models/schema";
import type { TrainingWorkerOverview } from "../workers/read-model";
import type { ObservedEpoch, OfflineRun } from "./history";
import type { TrainingAttempt, TrainingRun } from "./schema";
import type { TrainingRunStall } from "./stall";

interface ManagedRecord {
  kind: "managed";
  run: TrainingRun;
}
interface OfflineRecord {
  kind: "offline";
  run: OfflineRun;
}
export type TrainingRecord = ManagedRecord | OfflineRecord;

export type TrainingRunOverview = TrainingRecord & {
  dataset: NamedDataset | null;
  versionId: string | null;
  completed: number;
  best: { map50: number | null; map50To95: number | null } | null;
};

interface RecordDetail {
  dataset: Dataset | null;
  model: Model;
  currentVersionId: string | null;
  epochs: ObservedEpoch[];
  outputs: { id: string; selectedEpoch: number | null }[];
}

export type TrainingRecordDetail =
  ManagedTrainingDetail | (RecordDetail & OfflineRecord);

export interface ManagedTrainingDetail extends RecordDetail, ManagedRecord {
  dataset: Dataset;
  stall: TrainingRunStall | null;
  /** Active run for the same model blocking this paused/failed run from resuming. */
  blockedByRunId: string | null;
  /** Ordered newest first. */
  attempts: TrainingAttempt[];
  workers: TrainingWorkerOverview[];
}
