import { and, eq, gt, ne } from "drizzle-orm";

import type { AnnotationRef } from "../../domain/annotation/schema";
import type { Executor } from "../infra/db/client";
import { annotationRevisions as history } from "../infra/db/schema";

/** Any later revision touching the affected boxes blocks revert, even if a subsequent edit restored them. */
export async function inverseFor(
  opId: string,
  ref: AnnotationRef,
  db: Executor,
) {
  const [revision] = await db
    .select()
    .from(history)
    .where(and(eq(history.opId, opId), ne(history.source, "revert")));
  if (!revision) return null;
  const delta = { before: revision.delta.after, after: revision.delta.before };
  const ids = new Set([...delta.before, ...delta.after].map((b) => b.id));
  if (!ids.size) return { delta, changed: false };
  const later = await db
    .select({ delta: history.delta })
    .from(history)
    .where(
      and(
        eq(history.modelId, ref.modelId),
        eq(history.imageId, ref.digest),
        gt(history.sequence, revision.sequence),
      ),
    );
  const changed = later.some((r) =>
    [...r.delta.before, ...r.delta.after].some((b) => ids.has(b.id)),
  );
  return { delta, changed };
}
