import { z } from "zod";

import {
  annotationProgressSchema,
  annotationProposalSchema,
} from "../annotation-runs/schema";
import { detectionResultSchema } from "../detection/schema";
import { instancesFromDetection } from "./detection";
import {
  type AnnotationInstance,
  annotationRefSchema,
  annotationSchema,
  REVIEW_SOURCES,
  type ReviewSource,
} from "./schema";

const imageReadingsSchema = z.strictObject({
  revisionId: z.uuid().nullable(),
  // Experiment counts use the canonical annotation only when complete is true.
  complete: z.boolean(),
  ref: annotationRefSchema,
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  detection: detectionResultSchema.nullable(),
  proposal: annotationProposalSchema.nullable(),
  annotation: annotationSchema.nullable(),
  progress: annotationProgressSchema.nullable(),
  // Newest submitted calibration batch still pending review on this image.
  calibration: z.strictObject({ id: z.uuid() }).nullable(),
});

export type ImageReadings = z.infer<typeof imageReadingsSchema>;

export const reviewSchema = imageReadingsSchema.extend({
  filename: z.string(),
});

export type Review = z.infer<typeof reviewSchema>;

export function sourceInstances(
  readings: ImageReadings,
  source: ReviewSource,
): AnnotationInstance[] | null {
  switch (source) {
    case "review":
      return readings.annotation?.instances ?? null;
    case "proposal":
      return readings.proposal?.document.instances ?? null;
    case "detection":
      return readings.detection
        ? instancesFromDetection(readings.detection)
        : null;
  }
}

export function availableSources(readings: ImageReadings): ReviewSource[] {
  return REVIEW_SOURCES.filter(
    (source) => sourceInstances(readings, source) !== null,
  );
}

function readingSource(readings: ImageReadings): ReviewSource | null {
  return availableSources(readings)[0] ?? null;
}

export function annotationReading(readings: ImageReadings) {
  return {
    ref: readings.ref,
    revisionId: readings.revisionId,
    complete: readings.complete,
    width: readings.width,
    height: readings.height,
    reading: readingSource(readings),
    review: sourceInstances(readings, "review"),
    proposal: readings.proposal,
    detection: sourceInstances(readings, "detection"),
    progress: readings.progress,
  };
}
