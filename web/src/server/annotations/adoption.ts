import { and, asc, eq, gt, ne } from "drizzle-orm";

import {
  applyDelta,
  classifyImageScope,
  conflictsWithPending,
  deltaFor,
  diffBoxes,
  isCoverageComplete,
  locationFlag,
  permits,
  reclassifyOperation,
  type ScopeFilter,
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
  annotationGrants as grants,
  models,
} from "../infra/db/schema";
import { documentDigest } from "../infra/digest";
import { changesetItems, changesetMemberships } from "./changeset-queries";
import { refuse, requireBatch } from "./changesets";
import { inverseFor } from "./revert";
import { canonical, writeRevision } from "./revisions";

type Decision = {
  kind: "submit" | "apply" | "reject" | "revert";
  ids?: string[];
  /** Limits a decision to these images; without `ids` it takes all of theirs. */
  images?: string[];
  reclassify?: string;
  scope?: ScopeFilter;
};
export async function decideChanges(
  id: string,
  actor: string,
  decision: Decision,
  executor?: Executor,
) {
  const work = async (db: Executor) => {
    const batch = await requireBatch(id, db, true);
    const auto = decision.kind === "submit",
      undo = decision.kind === "revert";
    if (auto && batch.actor !== actor) refuse("Only the author can submit");
    if (auto && batch.frozen) return;
    if (!auto && !batch.frozen) refuse("Submit the changeset first");
    const members = await db
      .select({ digest: changesetImages.imageId })
      .from(changesetImages)
      .where(eq(changesetImages.changesetId, id))
      .orderBy(asc(changesetImages.imageId));
    // A stable lock order also serializes overlapping drafts submitted concurrently.
    for (const { digest } of members) await lockImage(digest, db);
    const { images, ops: batchOps } = await changesetItems(batch, db);
    const scope =
      decision.kind === "apply" && decision.scope?.datasetId
        ? decision.scope
        : null;
    const batchMemberships =
      auto || scope ? await changesetMemberships(batch, db, true) : [];
    const selected = decision.ids && new Set(decision.ids);
    const [model] = await db
      .select()
      .from(models)
      .where(eq(models.id, batch.modelId))
      .for("share");
    if (!model) return refuse("Missing model");
    const active =
      auto &&
      batch.instructionsHash === documentDigest(model.annotation.instructions)
        ? await db
            .select()
            .from(grants)
            .where(
              and(
                eq(grants.active, true),
                eq(grants.modelId, model.id),
                eq(grants.instructionsHash, batch.instructionsHash),
                gt(grants.remaining, 0),
              ),
            )
            .orderBy(asc(grants.id))
            .for("update")
        : [];
    if (auto)
      await db.update(batches).set({ frozen: true }).where(eq(batches.id, id));
    const only = decision.images && new Set(decision.images);
    for (const member of images) {
      if (only && !only.has(member.imageId)) continue;
      const ref = { digest: member.imageId, modelId: model.id };
      const ops = batchOps.filter((r) => r.imageId === ref.digest);
      const others = auto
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
      const memberships = batchMemberships.filter(
        (m) => m.imageId === ref.digest,
      );
      const membership = scope
        ? classifyImageScope(memberships, scope)
        : "exclusive";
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
      if (
        membership === "exclusive" &&
        !selected &&
        decision.kind === scanAction
      )
        await setCoverage(scanAction === "apply");
      for (const row of undo ? [...ops].reverse() : ops) {
        if (selected && !selected.has(row.id)) continue;
        if (row.status !== (undo ? "applied" : "pending")) continue;
        const save = (values: Partial<typeof changesetOps.$inferInsert>) =>
          db
            .update(changesetOps)
            .set(values)
            .where(eq(changesetOps.id, row.id));
        if (membership !== "exclusive") {
          await save({ conflict: `scope-${membership}` });
          continue;
        }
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
          auto &&
          [
            ...others,
            ...ops.filter((o) => o.id !== row.id && o.status === "pending"),
          ].some((o) => conflictsWithPending(delta, o))
        ) {
          await conflict("pending-overlap");
          continue;
        }
        const grant = active.find(
          (g) =>
            g.remaining > 0 &&
            permits(g.allowed, op, delta.before) &&
            classifyImageScope(memberships, g) === "exclusive",
        );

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
          auto ? "protected" : "human",
        );
        if ("conflict" in result) {
          await conflict(result.conflict);
          continue;
        }
        if (auto && !grant) continue;
        if (!delta.after.every((b) => model.classes.includes(b.class))) {
          await conflict("class-unavailable");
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
            source: undo ? "revert" : grant ? "grant" : "human",
            changesetId: id,
            opId: row.id,
            grantId: grant?.id,
          },
          complete,
        );
        if (grant) {
          grant.remaining--;
          await db
            .update(grants)
            .set({ remaining: grant.remaining })
            .where(eq(grants.id, grant.id));
        }
        await save({ decidedBy: actor, status: row.status, conflict: null });
      }
    }
  };
  return inTransaction(executor, work);
}
