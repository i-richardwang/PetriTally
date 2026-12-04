import type { AnnotationProgress } from "../annotation-runs/schema";
import type { AnnotationRef } from "./schema";

export interface PendingAnnotationOverview {
  ref: AnnotationRef;
  filename: string;
  progress: AnnotationProgress | null;
}

export interface PendingAnnotationsDetail {
  total: number;
  images: PendingAnnotationOverview[];
}
