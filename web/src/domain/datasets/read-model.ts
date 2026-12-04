import { z } from "zod";

import type { Review } from "../annotation/readings";
import type { DetectionQuality } from "../detection/schema";
import type { Model } from "../models/schema";
import type { TrainingRunOverview } from "../training/read-model";
import type { TrainingPreset, TrainingPresetId } from "../training/recipes";
import type { ImageSplit, TrainingRun } from "../training/schema";
import type { TrainingWorkerOverview } from "../workers/read-model";
import type { Dataset, DatasetImageRef } from "./schema";
import { datasetSchema } from "./schema";

export interface DatasetImageStep {
  digest: string;
  filename: string;
}

export interface DatasetImageDetail {
  dataset: Dataset;
  model: Model;
  review: Review;
  unclear: boolean;
  split: ImageSplit | null;
  position: { index: number; total: number };
  previous: DatasetImageStep | null;
  next: DatasetImageStep | null;
  nextUnreviewed: DatasetImageStep | null;
}

export interface DatasetDetail {
  dataset: Dataset;
  model: Model;
  images: DatasetImageOverview[];
  reviewedCount: number;
  pendingAiImages: number;
  training: DatasetTrainingReadiness;
  trainingPresets: readonly TrainingPreset[];
  defaultTrainingPresetId: TrainingPresetId;
  runs: TrainingRunOverview[];
}

export const datasetOverviewSchema = z.strictObject({
  dataset: datasetSchema,
  imageCount: z.number().int().nonnegative(),
  reviewedCount: z.number().int().nonnegative(),
});

export type DatasetOverview = z.infer<typeof datasetOverviewSchema>;

export interface DatasetTrainingReadiness {
  // Active training run for this model across any dataset.
  active: TrainingRun | null;
  reviewedSinceLastRun: number;
  workers: TrainingWorkerOverview[];
}

export type DatasetImageState = "reviewed" | "draft" | "detected" | "unread";

export interface DatasetImageOverview extends DatasetImageRef {
  filename: string;
  detectionCount: number | null;
  state: DatasetImageState;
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
