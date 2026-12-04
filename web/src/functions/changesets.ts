import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  annotationInstanceSchema,
  annotationRefSchema,
} from "../domain/annotation/schema";
import { resourceIdSchema } from "../domain/identifiers/schema";
import { classNameSchema } from "../domain/models/classes";
import {
  adoptClearImageSuggestions,
  changesetSummaries,
  changesetTask,
  confirmImageScan,
  decideImageSuggestions,
  pendingImageQueue,
  rejectImageScan,
  revertChangeset as revertBatch,
} from "../server/annotations/public";
import { snapshot } from "../server/infra/db/client";
import { requireModel } from "../server/models/public";
import { requireAccount } from "./access";

export const getChangesetList = createServerFn({ method: "GET" })
  .validator(z.strictObject({ modelId: resourceIdSchema }))
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot(async (db) => ({
      model: await requireModel(data.modelId, db),
      batches: await changesetSummaries(data.modelId, db),
      images: await pendingImageQueue(data.modelId, db),
    }));
  });

export const getChangeset = createServerFn({ method: "GET" })
  .validator(z.strictObject({ modelId: resourceIdSchema, id: z.uuid() }))
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot(async (db) => {
      const model = await requireModel(data.modelId, db);
      const task = await changesetTask(data.modelId, data.id, db);
      return task ? { model, ...task } : null;
    });
  });

export const revertChangeset = createServerFn({ method: "POST" })
  .validator(z.strictObject({ id: z.uuid() }))
  .handler(async ({ data }) =>
    revertBatch(data.id, (await requireAccount()).id),
  );

export const updateImageSuggestions = createServerFn({ method: "POST" })
  .validator(
    z
      .strictObject({
        ref: annotationRefSchema,
        scope: z.enum(["focused", "bulk"]),
        ids: z.array(z.uuid()).min(1),
        expectedRevisionId: z.uuid().nullable(),
        kind: z.enum(["apply", "reject"]),
        reclassify: classNameSchema.optional(),
      })
      .refine(
        (data) =>
          (data.scope !== "focused" || data.ids.length === 1) &&
          (!data.reclassify ||
            (data.kind === "apply" && data.scope === "focused")),
      ),
  )
  .handler(async ({ data }) =>
    decideImageSuggestions(data.ref, (await requireAccount()).id, data),
  );

export const confirmScan = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({
      ref: annotationRefSchema,
      changesetId: z.uuid(),
      scanOpIds: z.array(z.uuid()),
      revisionId: z.uuid().nullable(),
      base: z.array(annotationInstanceSchema).nullable(),
      instances: z.array(annotationInstanceSchema),
    }),
  )
  .handler(async ({ data }) => {
    const outcome = await confirmImageScan(
      data.ref,
      (await requireAccount()).id,
      data,
    );
    return { status: "saved" as const, ...outcome };
  });

export const rejectScan = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({
      ref: annotationRefSchema,
      changesetId: z.uuid(),
      expectedRevisionId: z.uuid().nullable(),
    }),
  )
  .handler(async ({ data }) =>
    rejectImageScan(
      data.ref,
      data.changesetId,
      data.expectedRevisionId,
      (await requireAccount()).id,
    ),
  );

export const acceptClearSuggestions = createServerFn({ method: "POST" })
  .validator(z.strictObject({ modelId: resourceIdSchema }))
  .handler(async ({ data }) => {
    const actor = (await requireAccount()).id;
    const queue = await snapshot((db) => pendingImageQueue(data.modelId, db));
    for (const image of queue)
      await adoptClearImageSuggestions(
        { modelId: data.modelId, digest: image.digest },
        actor,
      );
  });
