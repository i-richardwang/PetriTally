import { z } from "zod";

import {
  annotationInstanceSchema,
  annotationRefSchema,
  annotationSchema,
  REVIEW_SOURCES,
} from "../annotation/schema";
import { imageCoverageSchema } from "../images/coverage";
import { imageRectangleSchema } from "../images/geometry";
import { imageFrameSchema } from "../images/schema";
import { annotationConfigSchema } from "../models/annotation";
import { timestampSchema } from "../time";

export const ANNOTATION_RUN_STATUSES = [
  "running",
  "succeeded",
  "cancelled",
] as const;
const annotationInputSchema = z.union([
  z.array(annotationInstanceSchema).max(10000),
  z.enum(REVIEW_SOURCES),
  z.null(),
]);

// Redraw scope in source pixels; null redraws the entire image.
const annotationScopeSchema = z
  .array(imageRectangleSchema)
  .min(1)
  .max(64)
  .nullable();

export const annotationRunRequestSchema = z.strictObject({
  ref: annotationRefSchema,
  input: annotationInputSchema.default(null),
  scope: annotationScopeSchema.default(null),
});
export type StartAnnotationRun = z.infer<typeof annotationRunRequestSchema>;
export const annotationProgressSchema = z
  .strictObject({
    completed: z.number().int().nonnegative(),
    total: z.number().int().positive(),
  })
  .refine((v) => v.completed <= v.total, "Completed exceeds total");
export type AnnotationProgress = z.infer<typeof annotationProgressSchema>;

const uncertainIdsSchema = z.array(z.string().min(1));

export const annotationDefinitionSchema = z.strictObject({
  baseRevisionId: z.uuid().nullable().default(null),
  image: imageFrameSchema,
  input: z.array(annotationInstanceSchema).nullable(),
  inputUncertainIds: uncertainIdsSchema.optional(),
  scope: annotationScopeSchema,
  config: annotationConfigSchema,
  coverage: imageCoverageSchema.nullable(),
});
export type AnnotationDefinition = z.infer<typeof annotationDefinitionSchema>;

export const annotationContentSchema = z.strictObject({
  document: annotationSchema,
  uncertainIds: uncertainIdsSchema,
});
export type AnnotationContent = z.infer<typeof annotationContentSchema>;

export const annotationProposalSchema = annotationContentSchema.extend({
  changesetId: z.uuid().optional(),
  createdAt: timestampSchema,
});
export type AnnotationProposal = z.infer<typeof annotationProposalSchema>;
