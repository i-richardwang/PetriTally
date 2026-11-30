import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { database, type Executor } from "../infra/db/client";
import {
  annotationRevisions,
  annotations,
  annotationChangesets as batches,
  changesetImages,
  changesetOps,
  datasetImages,
  datasets,
  experimentObservationImages,
  experimentObservations,
} from "../infra/db/schema";
import { refuse, requireBatch } from "./changesets";

export async function listChangesets(modelId: string, executor?: Executor) {
  return (executor ?? (await database()))
    .select()
    .from(batches)
    .where(eq(batches.modelId, modelId))
    .orderBy(desc(batches.createdAt));
}
export async function changesetItems(
  batch: typeof batches.$inferSelect,
  db: Executor,
) {
  const { id } = batch;
  // The latest transition to complete (or independent full verification) owns coverage.
  const owner = db
    .select({ batchId: annotationRevisions.changesetId })
    .from(annotationRevisions)
    .where(
      and(
        eq(annotationRevisions.imageId, changesetImages.imageId),
        eq(annotationRevisions.modelId, batch.modelId),
        eq(annotationRevisions.complete, true),
        or(
          eq(annotationRevisions.beforeComplete, false),
          isNull(annotationRevisions.changesetId),
        ),
      ),
    )
    .orderBy(desc(annotationRevisions.sequence))
    .limit(1)
    .as("coverage_owner");
  const images = await db
    .select({
      ...getTableColumns(changesetImages),
      revisionId: annotations.revisionId,
      complete: sql<boolean>`coalesce(${annotations.complete}, false)`,
      coverageFromThisBatch: sql<boolean>`coalesce(${annotations.complete} and ${owner.batchId} = ${id}, false)`,
    })
    .from(changesetImages)
    .leftJoin(
      annotations,
      and(
        eq(annotations.imageId, changesetImages.imageId),
        eq(annotations.modelId, batch.modelId),
      ),
    )
    .leftJoinLateral(owner, sql`true`)
    .where(eq(changesetImages.changesetId, id));
  const ops = await db
    .select()
    .from(changesetOps)
    .where(eq(changesetOps.changesetId, id))
    .orderBy(asc(changesetOps.position));
  return { images, ops };
}
export async function changesetMemberships(
  batch: typeof batches.$inferSelect,
  db: Executor,
  lock = false,
) {
  const { id } = batch;
  const query = db
    .select({
      imageId: datasetImages.imageId,
      datasetId: datasets.id,
      name: datasets.name,
      split: datasetImages.split,
    })
    .from(changesetImages)
    .innerJoin(
      datasetImages,
      eq(datasetImages.imageId, changesetImages.imageId),
    )
    .innerJoin(datasets, eq(datasets.id, datasetImages.datasetId))
    .where(
      and(
        eq(changesetImages.changesetId, id),
        eq(datasets.modelId, batch.modelId),
      ),
    );
  return lock ? query.for("share", { of: datasetImages }) : query;
}
export async function changesetDetail(id: string, db: Executor) {
  const batch = await requireBatch(id, db);
  const { images, ops } = await changesetItems(batch, db);
  const memberships = await changesetMemberships(batch, db);
  const cell = experimentObservationImages,
    obs = experimentObservations;
  const cells = await db
    .select({
      imageId: cell.imageId,
      experiment: cell.experimentId,
      unit: cell.unitId,
      observation: cell.observationId,
    })
    .from(changesetImages)
    .innerJoin(cell, eq(cell.imageId, changesetImages.imageId))
    .innerJoin(
      obs,
      and(
        eq(obs.id, cell.observationId),
        eq(obs.experimentId, cell.experimentId),
      ),
    )
    .where(
      and(eq(changesetImages.changesetId, id), eq(obs.modelId, batch.modelId)),
    );
  const receipts = await db
    .select({
      opId: annotationRevisions.opId,
      actor: annotationRevisions.actor,
      source: annotationRevisions.source,
      grantId: annotationRevisions.grantId,
      revisionId: annotationRevisions.id,
      at: annotationRevisions.createdAt,
    })
    .from(annotationRevisions)
    .where(eq(annotationRevisions.changesetId, id))
    .orderBy(asc(annotationRevisions.sequence));
  return { batch, images, ops, memberships, cells, receipts };
}

export async function readChangesetOp(id: string, opId: string) {
  const db = await database();
  const [row] = await db
    .select({
      op: changesetOps.op,
      appliedDelta: annotationRevisions.delta,
      delta: changesetOps.delta,
      modelId: batches.modelId,
      imageId: changesetOps.imageId,
    })
    .from(changesetOps)
    .innerJoin(batches, eq(batches.id, changesetOps.changesetId))
    .leftJoin(
      annotationRevisions,
      and(
        eq(annotationRevisions.opId, changesetOps.id),
        ne(annotationRevisions.source, "revert"),
      ),
    )
    .where(and(eq(changesetOps.id, opId), eq(batches.id, id)));
  if (!row) return refuse("Unknown changeset operation");
  const { appliedDelta, ...proposal } = row;
  // Acknowledging a box flag records a decision with no changed boxes. Its crop uses the observed anchor.
  return {
    ...proposal,
    delta:
      appliedDelta && (appliedDelta.before.length || appliedDelta.after.length)
        ? appliedDelta
        : proposal.delta,
    recorded: appliedDelta !== null,
  };
}
