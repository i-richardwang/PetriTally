import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  annotationInstanceSchema,
  annotationRefSchema,
} from "../domain/annotation/schema";
import {
  annotationImageName,
  listAnnotationRevisions,
  pendingImageDigests,
  restoreAnnotationRevision,
  revisionAt,
  storeAnnotation,
} from "../server/annotations/public";
import { corpusNavigation } from "../server/corpus/public";
import { readUnclearImages } from "../server/images/public";
import { snapshot } from "../server/infra/db/client";
import { requireModel } from "../server/models/public";
import { readReview } from "../server/readings/public";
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
      queue: z.boolean().optional(),
      tag: z.uuid().optional(),
    }),
  )
  .handler(async ({ data: { queue, tag, ...ref } }) => {
    await requireAccount();
    return snapshot(async (db) => {
      const pending = queue ? await pendingImageDigests(ref.modelId, db) : [];
      const before = pending.filter((item) => item < ref.digest);
      const after = pending.filter((item) => item > ref.digest);
      const own = pending.includes(ref.digest);
      const corpus = queue
        ? null
        : await corpusNavigation(ref.modelId, ref.digest, tag, db);
      const filename =
        corpus?.sample.filename ??
        (await annotationImageName(ref.modelId, ref.digest, db));
      const review = await readReview(ref, filename, db);
      if (!review) return null;
      return {
        review,
        corpus,
        model: await requireModel(ref.modelId, db),
        unclear: (await readUnclearImages([ref.digest], db)).has(ref.digest),
        queue: queue
          ? {
              previous: before.at(-1),
              next: after[0],
              nextPending: after[0] ?? before[0],
              position: {
                index: before.length + 1,
                total: pending.length + (own ? 0 : 1),
              },
            }
          : null,
      };
    });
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
