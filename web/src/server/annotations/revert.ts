import { and, eq, sql } from "drizzle-orm";

import type { BoxDelta } from "../../domain/annotation/changesets";
import type { AnnotationRef } from "../../domain/annotation/schema";
import type { Executor } from "../infra/db/client";
import {
  type changesetOps,
  annotationRevisions as history,
} from "../infra/db/schema";

type AppliedOp = Pick<
  typeof changesetOps.$inferSelect,
  "appliedRevisionId" | "appliedDelta"
>;

/** Any later revision touching these box IDs blocks undo, even if it undid its own edits. */
export async function inverseFor(
  op: AppliedOp,
  ref: AnnotationRef,
  db: Executor,
) {
  if (!op.appliedRevisionId || !op.appliedDelta) return null;
  const [revision] = await db
    .select({ sequence: history.sequence })
    .from(history)
    .where(
      and(
        eq(history.modelId, ref.modelId),
        eq(history.imageId, ref.digest),
        eq(history.id, op.appliedRevisionId),
      ),
    );
  if (!revision) return null;
  const applied = op.appliedDelta;
  const delta: BoxDelta = { before: applied.after, after: applied.before };
  const ids = [
    ...new Set([...delta.before, ...delta.after].map((box) => box.id)),
  ];
  if (!ids.length) return { delta, changed: false };
  const [later] = await db
    .select({ one: sql`1` })
    .from(history)
    .where(
      and(
        eq(history.modelId, ref.modelId),
        eq(history.imageId, ref.digest),
        sql`${history.sequence} > ${revision.sequence}`,
        sql`exists (
        select 1 from jsonb_array_elements((${history.delta}->'before') || (${history.delta}->'after')) as changed(box)
        where changed.box->>'id' in (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})
      )`,
      ),
    )
    .limit(1);
  return { delta, changed: !!later };
}
