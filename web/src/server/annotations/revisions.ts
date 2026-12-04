import { and, eq } from "drizzle-orm";

import { deltaFor, type SemanticOp } from "../../domain/annotation/changesets";
import type {
  AnnotationDocument,
  AnnotationRef,
} from "../../domain/annotation/schema";
import { type Executor, operationTime, single } from "../infra/db/client";
import { annotationRevisions, annotations } from "../infra/db/schema";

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
type Provenance = Pick<Revision, "actor" | "source" | "changesetId" | "opId">;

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
  const deltas = ops
    .filter((op) => op.type !== "flag")
    .map((op) => deltaFor(op, current?.document.instances ?? []));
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
