import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  imageProgress,
  initialScanQueue,
} from "../domain/annotation/changesets";
import { resourceIdSchema } from "../domain/identifiers/schema";
import { boundingRectangle, sourcePixel } from "../domain/images/geometry";
import { classNameSchema } from "../domain/models/classes";
import { inspectRegion } from "../server/annotation-runs/public";
import {
  changesetDetail,
  changesetSummaries,
  decideChanges,
  readChangesetOp,
} from "../server/annotations/public";
import { readUnclearImages } from "../server/images/public";
import { snapshot } from "../server/infra/db/client";
import { requireModel } from "../server/models/public";
import { readReview } from "../server/readings/public";
import { requireAccount } from "./access";

/** A model's submitted AI annotation batches, each with how its review stands. */
export const getChangesetList = createServerFn({ method: "GET" })
  .validator(z.strictObject({ modelId: resourceIdSchema }))
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot(async (db) => ({
      model: await requireModel(data.modelId, db),
      batches: await changesetSummaries(data.modelId, db),
    }));
  });

/**
 * One batch for review: its summary, its operations and images, and the view
 * it opens in: an initial scan is reviewed image by image unless `view` asks
 * for its changes, a calibration change by change. The image view shows the
 * image `image` names, or else the first still waiting, with its readings,
 * and for an initial scan `initialQueue`: the model's initial scans still
 * waiting, in the batch list's order and keeping this one in its place, each
 * with how many of its changes need a look, so the review can move from one
 * to the next. A batch with no image to show opens on its changes.
 */
export const getChangeset = createServerFn({ method: "GET" })
  .validator(
    z.strictObject({
      modelId: resourceIdSchema,
      id: z.uuid(),
      view: z.enum(["image", "changes"]).optional(),
      image: z.string().min(1).optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot(async (db) => {
      const model = await requireModel(data.modelId, db);
      const summaries = await changesetSummaries(data.modelId, db);
      const summary = summaries.find((batch) => batch.id === data.id);
      if (!summary) return null;
      const detail = await changesetDetail(data.id, db);
      const changes = {
        model,
        summary,
        detail,
        view: "changes" as const,
        initialQueue: null,
        image: null,
      };
      if ((data.view ?? (summary.initial ? "image" : "changes")) !== "image")
        return changes;
      const waiting = imageProgress(detail.images, detail.ops).find(
        (image) => image.waiting,
      );
      const onView =
        detail.images.find((image) => image.imageId === data.image) ??
        detail.images.find((image) => image.imageId === waiting?.imageId) ??
        detail.images[0];
      const review =
        onView &&
        (await readReview(
          { modelId: data.modelId, digest: onView.imageId },
          onView.filename,
          db,
        ));
      if (!review) return changes;
      return {
        model,
        summary,
        detail,
        view: "image" as const,
        initialQueue: summary.initial
          ? initialScanQueue(summaries, summary.id).map((batch) => ({
              id: batch.id,
              checks: batch.pendingCheck,
            }))
          : null,
        image: {
          review,
          unclear: (await readUnclearImages([review.ref.digest], db)).has(
            review.ref.digest,
          ),
        },
      };
    });
  });

/**
 * A reviewer's decision over a batch: accepting, rejecting or reverting the
 * changes `ids` names and every change on the `images` named, or, with
 * neither, the whole batch; `reclassify` accepts a single box as another
 * class.
 */
export const updateChangeset = createServerFn({ method: "POST" })
  .validator(
    z
      .strictObject({
        id: z.uuid(),
        kind: z.enum(["apply", "reject", "revert"]),
        ids: z.array(z.uuid()).optional(),
        images: z.array(z.string().min(1)).optional(),
        reclassify: classNameSchema.optional(),
      })
      .refine(
        (data) => data.kind === "apply" || data.reclassify === undefined,
        "Only an accepted change takes another class",
      ),
  )
  .handler(async ({ data }) =>
    decideChanges(data.id, (await requireAccount()).id, data),
  );

/** The place a change touches, cropped from its image before and after it. */
export const getSpotCrop = createServerFn({ method: "GET" })
  .validator(z.strictObject({ id: z.uuid(), opId: z.uuid() }))
  .handler(async ({ data }) => {
    await requireAccount();
    const row = await readChangesetOp(data.id, data.opId);
    const { op, delta } = row;
    const regions = [...delta.before, ...delta.after].map((b) => b.bbox);
    if (op.type === "flag") {
      if (op.roi) regions.push(op.roi);
      if (op.point) regions.push(sourcePixel(op.point));
    }
    const roi = boundingRectangle(regions);
    const { before, after } = await inspectRegion(
      { modelId: row.modelId, digest: row.imageId },
      { roi },
      {
        delta,
        recorded: row.recorded,
        anchor: op.type === "flag" ? roi : undefined,
      },
    );
    return {
      before: before.toString("base64"),
      after: after.toString("base64"),
    };
  });
