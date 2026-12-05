import type { SampleOverview, TrainingReadiness } from "../corpus/read-model";
import type { ModelTag } from "../corpus/schema";
import type { TrainingRunOverview } from "../training/read-model";
import type { Tally } from "./classes";
import type { ModelRecords } from "./contracts";
import type { Model, ModelVersion } from "./schema";

export interface ModelOverview {
  confirmed: number;
  validation: number;
  activeTraining: "queued" | "running" | null;
  model: Model;
  records: ModelRecords;
  currentVersionId: string | null;
  activeExperimentsCount: number;
  pendingAiImages: number;
}
export const MODEL_TABS = ["versions", "samples", "experiments"] as const;
export interface ModelDetail extends ModelOverview {
  samplesTotal: number;
  experiments: {
    id: string;
    name: string;
    pinnedVersionId: string | null;
    archivedAt: string | null;
    observations: number;
    units: number;
  }[];
  versions: VersionOverview[];
  samples: SampleOverview[];
  tags: ModelTag[];
  training: TrainingReadiness;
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
  filename: string | null;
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
  unknownTrainingOverlap: boolean;
  impact: {
    followingExperiments: {
      id: string;
      name: string;
      unconfirmedPhotos: number;
    }[];
    pinnedExperimentsCount: number;
  };
}
