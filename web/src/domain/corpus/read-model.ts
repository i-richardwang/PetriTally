import type { DetectionQuality } from "../detection/schema";
import type { ImageSplit, TrainingRun } from "../training/schema";
import type { TrainingWorkerOverview } from "../workers/read-model";
export interface TrainingReadiness {
  // Active training run for this model.
  active: TrainingRun | null;
  reviewedSinceLastRun: number;
  workers: TrainingWorkerOverview[];
}

export type SampleState = "reviewed" | "draft" | "detected" | "unread";

export interface SampleOverview {
  digest: string;
  split: ImageSplit | null;
  splitLocked: boolean;
  tags: string[];
  dish: boolean;
  filename: string;
  detectionCount: number | null;
  state: SampleState;
  pendingAiCount: number;
  hasPendingScan: boolean;
  hasPendingAi: boolean;
  pendingAiInitial: boolean;
  reviewCount: number | null;
  draftCount: number | null;
  quality: DetectionQuality | null;
  // Unclear images are still included in training.
  unclear: boolean;
}
