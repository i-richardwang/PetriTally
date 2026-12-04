import { and, asc, eq, lte } from "drizzle-orm";

import {
  deltaFor,
  diffBoxes,
  type SemanticOp,
} from "../../domain/annotation/changesets";
import type {
  AnnotationDocument,
  AnnotationInstance,
  AnnotationRef,
} from "../../domain/annotation/schema";
import { type Executor, operationTime, single } from "../infra/db/client";
import {
  annotationChangesets,
  annotationRevisions,
  annotations,
  users,
} from "../infra/db/schema";

export function atRef(ref: AnnotationRef) {
  return and(
    eq(annotations.imageId, ref.digest),
    eq(annotations.modelId, ref.modelId),
  );
}
export async function canonical(
  ref: AnnotationRef,
  db: Executor,
): Promise<typeof annotations.$inferSelect | null> {
  const [row] = await db.select().from(annotations).where(atRef(ref));
  return row ?? null;
}
type Revision = typeof annotationRevisions.$inferInsert;
type Provenance = Pick<Revision, "actor" | "source" | "changesetId">;

/** Caller must hold the image lock. Compound operations record all deltas in a single revision. */
export async function writeRevision(
  db: Executor,
  ref: AnnotationRef,
  current: Awaited<ReturnType<typeof canonical>>,
  document: AnnotationDocument,
  ops: SemanticOp[],
  provenance: Provenance,
  complete: boolean,
  at?: Date,
) {
  const updatedAt = at ?? (await operationTime(db)),
    revisionId = crypto.randomUUID();
  const before = current?.document.instances ?? [];
  const deltas = diffBoxes(before, document.instances).map((op) =>
    deltaFor(op, before),
  );
  await db.insert(annotationRevisions).values({
    id: revisionId,
    beforeComplete: current?.complete ?? false,
    complete,
    parentRevisionId: current?.revisionId,
    imageId: ref.digest,
    modelId: ref.modelId,
    ...provenance,
    ops,
    delta: {
      before: deltas.flatMap((d) => d.before),
      after: deltas.flatMap((d) => d.after),
    },
    createdAt: updatedAt,
  });
  const values = { document, revisionId, updatedAt, complete };
  return single(
    await db
      .insert(annotations)
      .values({ imageId: ref.digest, modelId: ref.modelId, ...values })
      .onConflictDoUpdate({
        target: [annotations.imageId, annotations.modelId],
        set: values,
      })
      .returning(),
    "annotations",
  );
}

function revisionSubject(ref: AnnotationRef) {
  return and(
    eq(annotationRevisions.imageId, ref.digest),
    eq(annotationRevisions.modelId, ref.modelId),
  );
}

function replay(
  boxes: Map<string, AnnotationInstance>,
  delta: Revision["delta"],
) {
  const after = new Set(delta.after.map((box) => box.id));
  for (const box of delta.before) if (!after.has(box.id)) boxes.delete(box.id);
  for (const box of delta.after) boxes.set(box.id, box);
}

export async function revisionAt(
  ref: AnnotationRef,
  revisionId: string,
  db: Executor,
) {
  const [target] = await db
    .select({
      sequence: annotationRevisions.sequence,
      complete: annotationRevisions.complete,
    })
    .from(annotationRevisions)
    .where(and(revisionSubject(ref), eq(annotationRevisions.id, revisionId)));
  if (!target) return null;
  const chain = await db
    .select({ delta: annotationRevisions.delta })
    .from(annotationRevisions)
    .where(
      and(
        revisionSubject(ref),
        lte(annotationRevisions.sequence, target.sequence),
      ),
    )
    .orderBy(asc(annotationRevisions.sequence));
  const boxes = new Map<string, AnnotationInstance>();
  for (const { delta } of chain) replay(boxes, delta);
  return { complete: target.complete, instances: [...boxes.values()] };
}

export async function listAnnotationRevisions(
  ref: AnnotationRef,
  db: Executor,
) {
  const rows = await db
    .select({
      id: annotationRevisions.id,
      sequence: annotationRevisions.sequence,
      source: annotationRevisions.source,
      actor: annotationRevisions.actor,
      actorName: users.name,
      complete: annotationRevisions.complete,
      changesetId: annotationRevisions.changesetId,
      changesetTitle: annotationChangesets.title,
      createdAt: annotationRevisions.createdAt,
      delta: annotationRevisions.delta,
    })
    .from(annotationRevisions)
    .leftJoin(users, eq(users.id, annotationRevisions.actor))
    .leftJoin(
      annotationChangesets,
      eq(annotationChangesets.id, annotationRevisions.changesetId),
    )
    .where(revisionSubject(ref))
    .orderBy(asc(annotationRevisions.sequence));
  const boxes = new Map<string, AnnotationInstance>();
  return rows
    .map(({ delta, ...item }) => {
      const before = new Set(delta.before.map((box) => box.id));
      const updatedCount = delta.after.filter((box) =>
        before.has(box.id),
      ).length;
      replay(boxes, delta);
      return {
        ...item,
        actorName: item.actorName ?? item.actor,
        createdAt: item.createdAt.toISOString(),
        addedCount: delta.after.length - updatedCount,
        updatedCount,
        removedCount: delta.before.length - updatedCount,
        boxCount: boxes.size,
      };
    })
    .reverse();
}
