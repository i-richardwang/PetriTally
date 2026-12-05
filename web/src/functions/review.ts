import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  annotationInstanceSchema,
  annotationRefSchema,
} from "../domain/annotation/schema";
import { resourceIdSchema } from "../domain/identifiers/schema";
import {
  listAnnotationRevisions,
  restoreAnnotationRevision,
  revisionAt,
  storeAnnotation,
} from "../server/annotations/public";
import { snapshot } from "../server/infra/db/client";
import { annotationImage } from "../server/queries/public";
import { requireAccount } from "./access";
export const updateAnnotation = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({
      ref: annotationRefSchema,
      instances: z.array(annotationInstanceSchema),
      complete: z.literal(true).optional(),
      base: z.array(annotationInstanceSchema).nullable(),
      revisionId: z.uuid().nullable(),
      settleScanId: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    return storeAnnotation(
      data.ref,
      data.instances,
      data.base,
      (await requireAccount()).id,
      data.complete,
      {
        revisionId: data.revisionId,
        settleScanId: data.settleScanId,
      },
    );
  });

export const getAnnotationImage = createServerFn({ method: "GET" })
  .validator(
    annotationRefSchema.extend({
      version: resourceIdSchema.optional().catch(undefined),
      queue: z.boolean().optional(),
      tag: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireAccount();
    return annotationImage(data);
  });

const revisionRequest = annotationRefSchema.extend({ revisionId: z.uuid() });

export const getAnnotationHistory = createServerFn({ method: "GET" })
  .validator(annotationRefSchema)
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot((db) => listAnnotationRevisions(data, db));
  });

export const getAnnotationRevision = createServerFn({ method: "GET" })
  .validator(revisionRequest)
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot((db) => revisionAt(data, data.revisionId, db));
  });

export const restoreAnnotation = createServerFn({ method: "POST" })
  .validator(
    revisionRequest.extend({ expectedRevisionId: z.uuid().nullable() }),
  )
  .handler(async ({ data }) => ({
    revisionId: await restoreAnnotationRevision(
      data,
      data.revisionId,
      data.expectedRevisionId,
      (await requireAccount()).id,
    ),
  }));
