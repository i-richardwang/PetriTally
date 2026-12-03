import { and, asc, eq, inArray } from "drizzle-orm";

import {
  deltaFor,
  diffSweep,
  flagRegion,
  type SemanticOp,
} from "../../domain/annotation/changesets";
import {
  type AnnotationInstance,
  type AnnotationRef,
  annotationSchema,
} from "../../domain/annotation/schema";
import { AnnotationRunConflictError } from "../../domain/annotation-runs/errors";
import type {
  AnnotationContent,
  AnnotationDefinition,
} from "../../domain/annotation-runs/schema";
import { owns, regions } from "../../domain/annotation-runs/tasks";
import { assertInstanceClasses } from "../../domain/models/classes";
import { lockImage, requireStoredImage } from "../images/public";
import {
  type Executor,
  operationTime,
  single,
  transaction,
} from "../infra/db/client";
import {
  annotationRevisions,
  annotationChangesets as batches,
  changesetImages,
  changesetOps,
} from "../infra/db/schema";
import { documentDigest } from "../infra/digest";
import { requireModel } from "../models/public";
import { canonical } from "./revisions";

export function refuse(message: string): never {
  throw new AnnotationRunConflictError(message);
}
export async function requireBatch(id: string, db: Executor, lock = false) {
  const query = db.select().from(batches).where(eq(batches.id, id));
  const [batch] = await (lock ? query.for("update") : query);
  return batch ?? refuse("Unknown changeset");
}
export async function createChangeset(
  modelId: string,
  title: string,
  actor: string,
) {
  return transaction(async (db) => {
    const model = await requireModel(modelId, db);
    return single(
      await db
        .insert(batches)
        .values({
          id: crypto.randomUUID(),
          title,
          modelId,
          actor,
          instructionsHash: documentDigest(model.annotation.instructions),
          createdAt: await operationTime(db),
        })
        .returning(),
      "changeset",
    );
  });
}
async function observedBoxes(
  ref: AnnotationRef,
  baseRevisionId: string | null,
  db: Executor,
) {
  if (!baseRevisionId) return [];
  const current = await canonical(ref, db);
  if (current?.revisionId === baseRevisionId) return current.document.instances;
  const history = await db
    .select()
    .from(annotationRevisions)
    .where(
      and(
        eq(annotationRevisions.imageId, ref.digest),
        eq(annotationRevisions.modelId, ref.modelId),
      ),
    )
    .orderBy(asc(annotationRevisions.sequence));
  const boxes = new Map<string, AnnotationInstance>();
  for (const revision of history) {
    for (const b of revision.delta.before) boxes.delete(b.id);
    for (const b of revision.delta.after) boxes.set(b.id, b);
    if (revision.id === baseRevisionId) return [...boxes.values()];
  }
  return refuse("Unknown base revision for this image and model");
}
async function recordOps(
  id: string,
  ref: AnnotationRef,
  baseRevisionId: string | null,
  base: AnnotationInstance[],
  ops: SemanticOp[],
  fullScan: boolean,
  db: Executor,
) {
  const image = await requireStoredImage(ref.digest, db),
    model = await requireModel(ref.modelId, db);
  const rows = ops.map((op) => {
    const delta = deltaFor(op, base);
    annotationSchema.parse({
      schemaVersion: 1,
      image: { digest: ref.digest, width: image.width, height: image.height },
      instances: delta.after,
    });
    assertInstanceClasses(model.classes, delta.after, "Changeset");
    const r = flagRegion(op);
    if (
      r &&
      (r.x < 0 ||
        r.y < 0 ||
        r.x >= image.width ||
        r.y >= image.height ||
        r.x + r.width > image.width ||
        r.y + r.height > image.height)
    )
      refuse("Flag outside image");
    return {
      id: crypto.randomUUID(),
      changesetId: id,
      imageId: ref.digest,
      op,
      delta,
    };
  });
  const [existing] = await db
    .select()
    .from(changesetImages)
    .where(
      and(
        eq(changesetImages.changesetId, id),
        eq(changesetImages.imageId, ref.digest),
      ),
    );
  if (existing && existing.baseRevisionId !== baseRevisionId)
    refuse("Use the same observed base for this image");
  if (!existing)
    await db.insert(changesetImages).values({
      changesetId: id,
      imageId: ref.digest,
      baseRevisionId,
      fullScan,
    });
  // The batch row is locked. Replaying the same append returns the original receipts.
  const previous = existing
    ? await db
        .select({ id: changesetOps.id, op: changesetOps.op })
        .from(changesetOps)
        .where(
          and(
            eq(changesetOps.changesetId, id),
            eq(changesetOps.imageId, ref.digest),
          ),
        )
    : [];
  const ids = new Map(previous.map((row) => [documentDigest(row.op), row.id]));
  const fresh: typeof rows = [];
  const receipts = rows.map((row) => {
    const key = documentDigest(row.op),
      seen = ids.get(key);
    if (seen) return seen;
    fresh.push(row);
    ids.set(key, row.id);
    return row.id;
  });
  for (let offset = 0; offset < fresh.length; offset += 500)
    await db.insert(changesetOps).values(fresh.slice(offset, offset + 500));
  return receipts;
}
export async function appendChanges(
  id: string,
  digest: string,
  baseRevisionId: string | null,
  ops: SemanticOp[],
  actor: string,
) {
  return transaction(async (db) => {
    const batch = await requireBatch(id, db, true);
    if (batch.actor !== actor || batch.frozen)
      refuse("Changeset is not editable by this account");
    await lockImage(digest, db);
    const ref = { digest, modelId: batch.modelId };
    return recordOps(
      id,
      ref,
      baseRevisionId,
      await observedBoxes(ref, baseRevisionId, db),
      ops,
      false,
      db,
    );
  });
}
/**
 * A sweep freezes its base at start, compares only boxes centered in scanned tile cores,
 * and never removes a box added while it ran.
 */
export async function recordSweep(
  id: string,
  modelId: string,
  actor: string,
  definition: AnnotationDefinition,
  result: AnnotationContent,
  db: Executor,
) {
  const ref = { modelId, digest: definition.image.digest };
  await lockImage(ref.digest, db);
  const baseRevisionId = definition.baseRevisionId ?? null;
  const base = await observedBoxes(ref, baseRevisionId, db);
  const scanned = regions(definition);
  const observed = (boxes: AnnotationInstance[]) =>
    boxes.filter((box) =>
      scanned.some((region) => owns(region.core, box.bbox)),
    );
  const ops = diffSweep(
    observed(base),
    observed(result.document.instances),
    result.uncertainIds,
  );
  await db.insert(batches).values({
    id,
    modelId,
    title: "",
    actor,
    instructionsHash: documentDigest(definition.config.rules),
    createdAt: await operationTime(db),
  });
  await recordOps(id, ref, baseRevisionId, base, ops, !definition.scope, db);
}

/**
 * A person confirmed the whole image: what every whole-image scan still
 * proposed for it is settled by that confirmation. Its pending operations
 * leave the queue as rejected with `superseded`, so no batch keeps waiting on
 * an image a person has already verified, and none is ever applied over the
 * confirmed boxes. The caller holds the image lock, as decisions do.
 */
export async function settleScannedProposals(
  ref: AnnotationRef,
  actor: string,
  db: Executor,
) {
  const scanned = db
    .select({ id: changesetImages.changesetId })
    .from(changesetImages)
    .innerJoin(batches, eq(batches.id, changesetImages.changesetId))
    .where(
      and(
        eq(changesetImages.imageId, ref.digest),
        eq(changesetImages.fullScan, true),
        eq(batches.modelId, ref.modelId),
        eq(batches.frozen, true),
      ),
    );
  await db
    .update(changesetOps)
    .set({ status: "rejected", decidedBy: actor, conflict: "superseded" })
    .where(
      and(
        eq(changesetOps.imageId, ref.digest),
        eq(changesetOps.status, "pending"),
        inArray(changesetOps.changesetId, scanned),
      ),
    );
}
