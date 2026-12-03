/**
 * Where an image of a dataset stands, in the four states a reader filters
 * by: reviewed by a person, an AI proposal waiting for review, waiting for
 * review otherwise (a model count, or boxes saved without confirming the
 * whole image), or not yet counted. A later stage outranks an earlier one.
 */
export type DatasetImageState = "reviewed" | "proposed" | "detected" | "unread";

export const DATASET_IMAGE_STATES: readonly DatasetImageState[] = [
  "reviewed",
  "proposed",
  "detected",
  "unread",
];

interface StatedImage {
  partial?: boolean;
  reviewCount: number | null;
  proposalCount: number | null;
  detectionCount: number | null;
}

export function datasetImageState(image: StatedImage): DatasetImageState {
  if (image.partial) return "detected";
  if (image.reviewCount !== null) return "reviewed";
  if (image.proposalCount !== null) return "proposed";
  if (image.detectionCount !== null) return "detected";
  return "unread";
}

/**
 * What the state alone leaves unsaid: boxes saved without confirming the
 * whole image.
 */
export type DatasetImageNote = "partial";

export function datasetImageNote(image: StatedImage): DatasetImageNote | null {
  return image.partial ? "partial" : null;
}
