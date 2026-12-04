import type { DatasetImageState } from "../../domain/datasets/read-model";

export const DATASET_IMAGE_STATES = [
  "reviewed",
  "draft",
  "detected",
  "unread",
] as const satisfies readonly DatasetImageState[];
