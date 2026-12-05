import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  annotationInstanceSchema,
  annotationRefSchema,
} from "../domain/annotation/schema";
import { resourceIdSchema } from "../domain/identifiers/schema";
import {
  confirmImageScan,
  listAnnotationRevisions,
  restoreAnnotationRevision,
  revisionAt,
  storeAnnotation,
} from "../server/annotations/public";
import { snapshot } from "../server/infra/db/client";
import { annotationImage } from "../server/queries/public";
import { requireAccount } from "./access";
export const saveAnnotation = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({
      ref: annotationRefSchema,
      instances: z.array(annotationInstanceSchema),
      expectedRevisionId: z.uuid().nullable(),
      decision: z.discriminatedUnion("kind", [
        z.strictObject({
          kind: z.literal("save"),
          complete: z.boolean(),
          settleScanId: z.uuid().optional(),
        }),
        z.strictObject({
          kind: z.literal("confirmScan"),
          changesetId: z.uuid(),
          opIds: z.array(z.uuid()),
        }),
      ]),
    }),
  )
  .handler(async ({ data }) => {
    const actor = (await requireAccount()).id;
    if (data.decision.kind === "confirmScan") {
      const result = await confirmImageScan(data.ref, actor, {
        ...data.decision,
        instances: data.instances,
        expectedRevisionId: data.expectedRevisionId,
      });
      return { status: "saved" as const, ...result };
    }
    return storeAnnotation(
      data.ref,
      data.instances,
      data.expectedRevisionId,
      actor,
      data.decision.complete,
      data.decision.settleScanId,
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
