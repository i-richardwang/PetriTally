import type { AnnotationRef } from "../annotation/schema";

export type ImagePlace =
  | { experiment: string; unit: string; observedOn: string }
  | { dataset: string };

export interface ImageSearchOverview {
  ref: AnnotationRef;
  filename: string;
  places: ImagePlace[];
}
