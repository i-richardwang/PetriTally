import type { PhotoBatch } from "./schema";

export interface PhotoBatchOverview extends PhotoBatch {
  photoCount: number;
}

export interface BatchPhotoOverview {
  digest: string;
  filename: string;
  width: number;
  height: number;
  bytes: number;
}

export interface PhotoBatchDetail {
  batch: PhotoBatch;
  /** Ordered by `filename`. */
  photos: BatchPhotoOverview[];
}
