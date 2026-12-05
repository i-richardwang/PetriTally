import type { DatasetOverview } from "../datasets/read-model";
import type { TrainingRunOverview } from "../training/read-model";
import type { Tally } from "./classes";
import type { ModelRecords } from "./contracts";
import type { Model, ModelVersion } from "./schema";

export interface ModelOverview {
  model: Model;
  records: ModelRecords;
  currentVersionId: string | null;
  activeExperimentsCount: number;
  pendingAiImages: number;
}
export interface ModelDetail extends ModelOverview {
  experiments: {
    id: string;
    name: string;
    pinnedVersionId: string | null;
    archivedAt: string | null;
    observations: number;
    units: number;
  }[];
  versions: VersionOverview[];
  datasets: DatasetOverview[];
  runs: TrainingRunOverview[];
  aiReview: AiReviewSummary;
}

export interface AiReviewSummary {
  batches: number;
  pendingImages: number;
  firstPendingImage: string | null;
}

export interface VersionOverview {
  version: ModelVersion;
  training: {
    runId: string;
    images: number | null;
  } | null;
  current: boolean;
  /** Null for the current version or versions without held-out validation images. */
  comparison: VersionComparison | null;
}

export type ComparedReading = Tally | "failed" | null;

export interface ComparedImage {
  digest: string;
  /** Null if the image was removed from its source dataset. */
  dataset: { id: string; filename: string } | null;
  reviewed: Tally;
  candidate: ComparedReading;
  /** Always null when the model has no current version. */
  current: ComparedReading;
}

export interface CountAccuracy {
  /** Per-class mean absolute count error per image. */
  meanError: Record<string, number>;
}

interface ReadProgress {
  read: number;
  failed: number;
}

/** Validation comparison against the current version; `accuracy` is computed only over images both versions read. */
export interface VersionComparison {
  currentVersionId: string | null;
  heldOut: number;
  candidate: ReadProgress;
  current: ReadProgress | null;
  scored: number;
  accuracy: {
    candidate: CountAccuracy;
    current: CountAccuracy | null;
  } | null;
}

export interface VersionComparisonImages extends VersionComparison {
  images: ComparedImage[];
}

export interface VersionComparisonDetail extends VersionComparisonImages {
  impact: {
    followingExperiments: {
      id: string;
      name: string;
      unconfirmedPhotos: number;
    }[];
    pinnedExperimentsCount: number;
  };
}
