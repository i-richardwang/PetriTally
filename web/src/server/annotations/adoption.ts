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

type Decision = {
  kind: "submit" | "apply" | "reject" | "revert";
  ids?: string[];
  /** Limits a decision to these images; without `ids` it takes all of theirs. */
  images?: string[];
  reclassify?: string;
};
/**
 * A decision over a batch. Submitting freezes the author's draft and marks,
 * for review, each change that overlaps another pending change or no longer
 * fits the canonical boxes (`applyDelta`'s protected mode), so a reviewer
 * looks at it rather than accepting it with the certain suggestions; it
 * writes nothing. Every canonical write is a reviewer's decision: applying,
 * rejecting or reverting the changes it names.
 */
export async function decideChanges(
  id: string,
  actor: string,
  decision: Decision,
  executor?: Executor,
) {
  const work = async (db: Executor) => {
    const batch = await requireBatch(id, db, true);
    const submit = decision.kind === "submit",
      undo = decision.kind === "revert";
    if (submit && batch.actor !== actor) refuse("Only the author can submit");
    if (submit && batch.frozen) return;
    if (!submit && !batch.frozen) refuse("Submit the changeset first");
    const members = await db
      .select({ digest: changesetImages.imageId })
      .from(changesetImages)
      .where(eq(changesetImages.changesetId, id))
      .orderBy(asc(changesetImages.imageId));
    // A stable lock order also serializes overlapping drafts submitted concurrently.
    for (const { digest } of members) await lockImage(digest, db);
    const { images, ops: batchOps } = await changesetItems(batch, db);
    const selected = decision.ids && new Set(decision.ids);
    const [model] = await db
      .select()
      .from(models)
      .where(eq(models.id, batch.modelId))
      .for("share");
    if (!model) return refuse("Missing model");
    if (submit)
      await db.update(batches).set({ frozen: true }).where(eq(batches.id, id));
    const only = decision.images && new Set(decision.images);
    for (const member of images) {
      if (only && !only.has(member.imageId)) continue;
      const ref = { digest: member.imageId, modelId: model.id };
      const ops = batchOps.filter((r) => r.imageId === ref.digest);
      const others = submit
        ? await db
            .select({ delta: changesetOps.delta, op: changesetOps.op })
            .from(changesetOps)
            .innerJoin(batches, eq(batches.id, changesetOps.changesetId))
            .where(
              and(
                eq(batches.modelId, model.id),
                eq(changesetOps.imageId, ref.digest),
                ne(changesetOps.changesetId, id),
                eq(changesetOps.status, "pending"),
              ),
            )
        : [];
      const image = await requireStoredImage(ref.digest, db);
      let current = await canonical(ref, db);
      const frame = {
        digest: ref.digest,
        width: image.width,
        height: image.height,
      };
      const document = () =>
        current?.document ?? {
          schemaVersion: 1 as const,
          image: frame,
          instances: [],
        };
      const setCoverage = async (complete: boolean) => {
        current = await writeRevision(
          db,
          ref,
          current,
          document(),
          [],
          { actor, source: undo ? "revert" : "human", changesetId: id },
          complete,
        );
      };
      const scanAction = scanCoverageAction(member, ops);
      if (!selected && decision.kind === scanAction)
        await setCoverage(scanAction === "apply");
      for (const row of undo ? [...ops].reverse() : ops) {
        if (selected && !selected.has(row.id)) continue;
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
          ) {
            await setCoverage(true);
          }
          continue;
        }
        const op = row.op;
        if (!undo && locationFlag(op)) continue;
        let delta = row.delta;
        const conflict = async (reason: string) => {
          await save({ conflict: reason });
        };
        if (
          submit &&
          [
            ...others,
            ...ops.filter((o) => o.id !== row.id && o.status === "pending"),
          ].some((o) => conflictsWithPending(delta, o))
        ) {
          await conflict("pending-overlap");
          continue;
        }
        const original = current?.document.instances ?? [];
        let effective: SemanticOp[] = [op];
        if (undo) {
          const inverse = await inverseFor(row.id, ref, db);
          if (!inverse) return refuse("Missing applied revision");
          delta = inverse.delta;
          if (inverse.changed) {
            await conflict("later-edit");
            continue;
          }
        } else if (decision.reclassify) {
          const edit = reclassifyOperation(op, decision.reclassify);
          delta = deltaFor(edit, row.delta.before);
          effective = [edit];
        }
        const result = applyDelta(
          original,
          delta,
          submit ? "protected" : "human",
        );
        if ("conflict" in result) {
          await conflict(result.conflict);
          continue;
        }
        if (!delta.after.every((b) => model.classes.includes(b.class))) {
          await conflict("class-unavailable");
          continue;
        }
        if (submit) continue;
        row.status = undo ? "reverted" : "applied";
        const complete =
          !(undo && member.coverageFromThisBatch) &&
          isCoverageComplete(!!current?.complete, member.fullScan, ops);
        const document = annotationSchema.parse({
          schemaVersion: 1,
          image: frame,
          instances:
            op.type === "flag" && !decision.reclassify && !undo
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
  };
  return inTransaction(executor, work);
}
