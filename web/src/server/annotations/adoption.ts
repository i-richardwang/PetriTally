import { and, asc, eq, ne } from "drizzle-orm";

import {
  applyDelta,
  conflictsWithPending,
  deltaFor,
  diffBoxes,
  isCoverageComplete,
  locationFlag,
  reclassifyOperation,
  type SemanticOp,
  scanCoverageAction,
} from "../../domain/annotation/changesets";
import { annotationSchema } from "../../domain/annotation/schema";
import { lockImage, requireStoredImage } from "../images/public";
import { type Executor, inTransaction } from "../infra/db/client";
import {
  annotationChangesets as batches,
  changesetImages,
  changesetOps,
  models,
} from "../infra/db/schema";
import { changesetItems } from "./changeset-queries";
import { refuse, requireBatch } from "./changesets";
import { inverseFor } from "./revert";
import { canonical, writeRevision } from "./revisions";

/**
 * Takes the locks of a batch's images in digest order. A stable order also
 * serializes overlapping drafts submitted or decided concurrently.
 */
async function lockBatchImages(id: string, db: Executor) {
  const members = await db
    .select({ digest: changesetImages.imageId })
    .from(changesetImages)
    .where(eq(changesetImages.changesetId, id))
    .orderBy(asc(changesetImages.imageId));
  for (const { digest } of members) await lockImage(digest, db);
}

async function lockModel(id: string, db: Executor) {
  const [model] = await db
    .select()
    .from(models)
    .where(eq(models.id, id))
    .for("share");
  return model ?? refuse("Missing model");
}

/**
 * The author freezes a draft for review. Submitting writes no annotation: it
 * marks, for a reviewer, each change that overlaps another pending change,
 * no longer fits the canonical boxes (`applyDelta`'s protected mode) or
 * names a class the model no longer has, so the change waits for a look
 * rather than being accepted with the certain suggestions. Submitting a
 * frozen batch again changes nothing.
 */
export async function submitChangeset(
  id: string,
  actor: string,
  executor?: Executor,
) {
  return inTransaction(executor, async (db) => {
    const batch = await requireBatch(id, db, true);
    if (batch.actor !== actor) refuse("Only the author can submit");
    if (batch.frozen) return;
    await lockBatchImages(id, db);
    const model = await lockModel(batch.modelId, db);
    const { images, ops: batchOps } = await changesetItems(batch, db);
    await db.update(batches).set({ frozen: true }).where(eq(batches.id, id));
    for (const { imageId } of images) {
      const ops = batchOps.filter((row) => row.imageId === imageId);
      const others = await db
        .select({ delta: changesetOps.delta, op: changesetOps.op })
        .from(changesetOps)
        .innerJoin(batches, eq(batches.id, changesetOps.changesetId))
        .where(
          and(
            eq(batches.modelId, model.id),
            eq(changesetOps.imageId, imageId),
            ne(changesetOps.changesetId, id),
            eq(changesetOps.status, "pending"),
          ),
        );
      const instances =
        (await canonical({ digest: imageId, modelId: model.id }, db))?.document
          .instances ?? [];
      for (const row of ops) {
        if (row.status !== "pending" || locationFlag(row.op)) continue;
        const rivals = [...others, ...ops.filter((o) => o.id !== row.id)];
        const placed = applyDelta(instances, row.delta, "protected");
        const conflict = rivals.some((o) => conflictsWithPending(row.delta, o))
          ? "pending-overlap"
          : "conflict" in placed
            ? placed.conflict
            : row.delta.after.every((b) => model.classes.includes(b.class))
              ? null
              : "class-unavailable";
        if (conflict)
          await db
            .update(changesetOps)
            .set({ conflict })
            .where(eq(changesetOps.id, row.id));
      }
    }
  });
}

/**
 * A reviewer's decision over a submitted batch, the only way its changes
 * reach the canonical boxes: applying, rejecting or reverting the changes
 * `ids` names and every change on the `images` named, or, with neither, the
 * whole batch. An image taken whole also takes its scan-only coverage
 * (`scanCoverageAction`). `reclassify` accepts a single box as another class.
 */
export type Decision = {
  ids?: string[];
  images?: string[];
} & ({ kind: "apply"; reclassify?: string } | { kind: "reject" | "revert" });

export async function decideChanges(
  id: string,
  actor: string,
  decision: Decision,
  executor?: Executor,
) {
  return inTransaction(executor, async (db) => {
    const batch = await requireBatch(id, db, true);
    if (!batch.frozen) refuse("Submit the changeset first");
    await lockBatchImages(id, db);
    const model = await lockModel(batch.modelId, db);
    const { images, ops: batchOps } = await changesetItems(batch, db);
    const undo = decision.kind === "revert";
    const reclassify =
      decision.kind === "apply" ? decision.reclassify : undefined;
    const byId = decision.ids && new Set(decision.ids),
      byImage = decision.images && new Set(decision.images);
    for (const member of images) {
      const ref = { digest: member.imageId, modelId: model.id };
      const ops = batchOps.filter((r) => r.imageId === ref.digest);
      const whole = (!byId && !byImage) || !!byImage?.has(ref.digest);
      const taken = ops.filter((row) => whole || byId?.has(row.id));
      if (!whole && !taken.length) continue;
      const image = await requireStoredImage(ref.digest, db);
      let current = await canonical(ref, db);
      const frame = {
        digest: ref.digest,
        width: image.width,
        height: image.height,
      };
      const setCoverage = async (complete: boolean) => {
        current = await writeRevision(
          db,
          ref,
          current,
          current?.document ?? {
            schemaVersion: 1 as const,
            image: frame,
            instances: [],
          },
          [],
          { actor, source: undo ? "revert" : "human", changesetId: id },
          complete,
        );
      };
      if (whole && decision.kind === scanCoverageAction(member, ops))
        await setCoverage(decision.kind === "apply");
      for (const row of undo ? [...taken].reverse() : taken) {
        if (row.status !== (undo ? "applied" : "pending")) continue;
        const save = (values: Partial<typeof changesetOps.$inferInsert>) =>
          db
            .update(changesetOps)
            .set(values)
            .where(eq(changesetOps.id, row.id));
        if (decision.kind === "reject") {
          row.status = "rejected";
          await save({ decidedBy: actor, status: row.status, conflict: null });
          if (
            !current?.complete &&
            isCoverageComplete(false, member.fullScan, ops)
          )
            await setCoverage(true);
          continue;
        }
        const op = row.op;
        if (!undo && locationFlag(op)) continue;
        let delta = row.delta;
        let effective: SemanticOp[] = [op];
        if (undo) {
          const inverse = await inverseFor(row.id, ref, db);
          if (!inverse) return refuse("Missing applied revision");
          if (inverse.changed) {
            await save({ conflict: "later-edit" });
            continue;
          }
          delta = inverse.delta;
        } else if (reclassify) {
          const edit = reclassifyOperation(op, reclassify);
          delta = deltaFor(edit, row.delta.before);
          effective = [edit];
        }
        const original = current?.document.instances ?? [];
        const result = applyDelta(original, delta, "human");
        if ("conflict" in result) {
          await save({ conflict: result.conflict });
          continue;
        }
        if (!delta.after.every((b) => model.classes.includes(b.class))) {
          await save({ conflict: "class-unavailable" });
          continue;
        }
        row.status = undo ? "reverted" : "applied";
        const complete =
          !(undo && member.coverageFromThisBatch) &&
          isCoverageComplete(!!current?.complete, member.fullScan, ops);
        const document = annotationSchema.parse({
          schemaVersion: 1,
          image: frame,
          instances:
            op.type === "flag" && !reclassify && !undo
              ? original
              : result.instances,
        });
        if (undo) effective = diffBoxes(original, result.instances);
        current = await writeRevision(
          db,
          ref,
          current,
          document,
          effective,
          {
            actor,
            source: undo ? "revert" : "human",
            changesetId: id,
            opId: row.id,
          },
          complete,
        );
        await save({ decidedBy: actor, status: row.status, conflict: null });
      }
    }
  });
}
