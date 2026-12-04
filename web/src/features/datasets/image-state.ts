export type DatasetImageState = "reviewed" | "proposed" | "detected" | "unread";

export const DATASET_IMAGE_STATES: readonly DatasetImageState[] = [
  "reviewed",
  "proposed",
  "detected",
  "unread",
];

export interface StatedImage {
  partial?: boolean;
  reviewCount: number | null;
  proposalCount: number | null;
  detectionCount: number | null;
}

export function datasetImageState(image: StatedImage): DatasetImageState {
  // Partial saves (unconfirmed coverage) remain in the "detected" (to-review) state even when reviewCount is set.
  if (image.partial) return "detected";
  if (image.reviewCount !== null) return "reviewed";
  if (image.proposalCount !== null) return "proposed";
  if (image.detectionCount !== null) return "detected";
  return "unread";
}
