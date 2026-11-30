import { eq } from "drizzle-orm";

import type { Overlay } from "../../domain/annotation/changesets";
import {
  applyDelta,
  isCoverageComplete,
} from "../../domain/annotation/changesets";
import { annotationSchema } from "../../domain/annotation/schema";
import { TrainingRunConflictError } from "../../domain/training/errors";
import { changesetItems } from "../annotations/public";
import { listImageRecords, type ReviewedRecord } from "../datasets/public";
import type { Executor } from "../infra/db/client";
import { annotationChangesets } from "../infra/db/schema";

/** Build an independent frozen input. A split filter includes only previously assigned members. */
export async function overlayRecords(
  datasetId: string,
  modelId: string,
  classes: string[],
  overlay: Overlay,
  db: Executor,
): Promise<ReviewedRecord[]> {
  const [batch] = await db
    .select()
    .from(annotationChangesets)
    .where(eq(annotationChangesets.id, overlay.changesetId))
    .for("share");
  if (!batch?.frozen || batch.modelId !== modelId)
    throw new TrainingRunConflictError(
      "Select a submitted changeset for this model",
    );
  const { images, ops } = await changesetItems(batch, db);
  const records = await listImageRecords(datasetId, db);
  const selected = new Set(overlay.opIds ?? ops.map((row) => row.id));
  let used = false;
  const result = records.flatMap((record) => {
    const { image } = record;
    const original =
      record.annotation && record.complete
        ? [{ ...record, annotation: record.annotation }]
        : [];
    const member = images.find((m) => m.imageId === image.digest);
    if (!member || (overlay.split && image.split !== overlay.split))
      return original;
    const changes = ops.filter((o) => o.imageId === image.digest);
    if (
      !isCoverageComplete(record.complete, member.fullScan, changes, selected)
    )
      return [];
    let instances = record.annotation?.instances ?? [];
    for (const row of changes) {
      // Previously adopted operations are already in the canonical base.
      if (
        row.status === "applied" &&
        row.op.type !== "flag" &&
        selected.has(row.id)
      )
        used = true;
      if (
        row.status !== "pending" ||
        row.op.type === "flag" ||
        !selected.has(row.id)
      )
        continue;
      const result = applyDelta(instances, row.delta);
      if (
        "conflict" in result ||
        !row.delta.after.every((b) => classes.includes(b.class))
      )
        throw new TrainingRunConflictError(
          "Trial changes conflict on image " +
            image.digest +
            " at operation " +
            row.id,
        );
      used = true;
      instances = result.instances;
    }
    if (!record.complete && member.fullScan) used = true;
    const annotation = annotationSchema.parse({
      schemaVersion: 1,
      image: { digest: image.digest, width: image.width, height: image.height },
      instances,
    });
    return [{ ...record, annotation }];
  });
  if (!used)
    throw new TrainingRunConflictError(
      "No eligible changes for this dataset and split",
    );
  return result;
}
