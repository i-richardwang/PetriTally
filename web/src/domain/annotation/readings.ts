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

/**
 * One image as it is read for one model.
 *
 * The workbench can display the canonical annotation at any coverage level,
 * the newest completed sweep proposal and the model detection. The canonical
 * head supplies its revision, provenance and coverage. Experiment counts
 * use the canonical tally only once coverage is complete.
 */
const imageReadingsSchema = z.strictObject({
  revisionId: z.uuid().nullable(),
  aiApplied: z.boolean(),
  complete: z.boolean(),
  ref: annotationRefSchema,
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  detection: detectionResultSchema.nullable(),
  proposal: annotationProposalSchema.nullable(),
  annotation: annotationSchema.nullable(),
  progress: annotationProgressSchema.nullable(),
  /**
   * The newest submitted calibration still waiting on this image, a change
   * on part of it or a whole-image redraw of it once reviewed, which a
   * person reviews in that batch.
   */
  calibration: z.strictObject({ id: z.uuid() }).nullable(),
});

export type ImageReadings = z.infer<typeof imageReadingsSchema>;

/** The readings as a page shows them, under the name the page knows the file by. */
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

/**
 * The readings as an agent reads them: every reading as boxes in source
 * pixels, and which one the image reads by. A run names one of these
 * readings as the boxes it begins from.
 */
export function annotationReading(readings: ImageReadings) {
  return {
    ref: readings.ref,
    revisionId: readings.revisionId,
    aiApplied: readings.aiApplied,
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
