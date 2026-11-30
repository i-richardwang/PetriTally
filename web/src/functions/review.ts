import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  annotationInstanceSchema,
  annotationRefSchema,
} from "../domain/annotation/schema";
import { storeAnnotation } from "../server/annotations/public";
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
    }),
  )
  .handler(async ({ data }) => {
    await storeAnnotation(
      data.ref,
      data.instances,
      data.base,
      (await requireAccount()).id,
      data.complete,
    );
    return { status: "saved" } as const;
  });

export const getAnnotationImage = createServerFn({ method: "GET" })
  .validator(annotationRefSchema)
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot(async (db) => {
      const review = await readReview(data, data.digest, db);
      if (!review) return null;
      return {
        review,
        model: await requireModel(data.modelId, db),
        unclear: (await readUnclearImages([data.digest], db)).has(data.digest),
      };
    });
  });
