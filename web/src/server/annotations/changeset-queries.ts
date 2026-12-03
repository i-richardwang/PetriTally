import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  isNull,
  ne,
  or,
  type SQLWrapper,
  sql,
} from "drizzle-orm";

import { identifierLabel } from "../../domain/identifiers/schema";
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

/**
 * The filename an image of the model goes by: the first among the model's
 * datasets that hold it, or else among the observations it was taken for.
 * `imageId` is a column of the enclosing query, which joins another table so
 * that Drizzle writes the column with its table and the subqueries correlate.
 */
function imageFilename(imageId: SQLWrapper, modelId: string) {
  const cell = experimentObservationImages,
    obs = experimentObservations;
  return sql<string | null>`coalesce(
    (select ${datasetImages.filename} from ${datasetImages}
      inner join ${datasets} on ${datasets.id} = ${datasetImages.datasetId}
      where ${datasetImages.imageId} = ${imageId} and ${datasets.modelId} = ${modelId}
      order by ${datasetImages.filename} limit 1),
    (select ${cell.filename} from ${cell}
      inner join ${obs} on ${obs.id} = ${cell.observationId} and ${obs.experimentId} = ${cell.experimentId}
      where ${cell.imageId} = ${imageId} and ${obs.modelId} = ${modelId}
      order by ${cell.filename} limit 1))`;
}

export async function listChangesets(modelId: string, executor?: Executor) {
  return (executor ?? (await database()))
    .select()
    .from(batches)
    .where(eq(batches.modelId, modelId))
    .orderBy(desc(batches.createdAt));
}
/**
 * Each submitted batch of a model with what a reviewer needs to choose one:
 * how many images it touches (and how many sit in a validation split), a
 * filename to name an untitled batch by, whether it is an initial whole-image
 * scan, and how its operations stand. `pendingCheck` counts pending
 * operations a person must look at (uncertain, flags, conflicts);
 * `unconfirmedScans` counts scanned images with no operation, unchanged since
 * the scan, whose coverage still waits for confirmation; `waitingImages` counts the images with
 * anything still waiting, a pending operation or an unconfirmed scan.
 */
export async function changesetSummaries(modelId: string, db: Executor) {
  const valMember = db
    .select({ one: sql`1` })
    .from(datasetImages)
    .innerJoin(datasets, eq(datasets.id, datasetImages.datasetId))
    .where(
      and(
        eq(datasetImages.imageId, changesetImages.imageId),
        eq(datasets.modelId, modelId),
        eq(datasetImages.split, "val"),
      ),
    );
  const opsOfImage = db
    .select({ one: sql`1` })
    .from(changesetOps)
    .where(
      and(
        eq(changesetOps.changesetId, changesetImages.changesetId),
        eq(changesetOps.imageId, changesetImages.imageId),
      ),
    );
  const pendingOfImage = db
    .select({ one: sql`1` })
    .from(changesetOps)
    .where(
      and(
        eq(changesetOps.changesetId, changesetImages.changesetId),
        eq(changesetOps.imageId, changesetImages.imageId),
        eq(changesetOps.status, "pending"),
      ),
    );
  // `scanCoverageAction`'s "apply": a scan that proposed nothing on an image
  // nobody has changed since.
  const unconfirmedScan = sql`(${changesetImages.fullScan} and not coalesce(${annotations.complete}, false) and ${annotations.revisionId} is not distinct from ${changesetImages.baseRevisionId} and not ${exists(opsOfImage)})`;
  const imageStats = db
    .select({
      changesetId: changesetImages.changesetId,
      images: sql<number>`count(*)::int`.as("images"),
      valImages:
        sql<number>`(count(*) filter (where ${exists(valMember)}))::int`.as(
          "val_images",
        ),
      initial:
        sql<boolean>`bool_and(${changesetImages.fullScan} and ${changesetImages.baseRevisionId} is null)`.as(
          "initial",
        ),
      unconfirmedScans:
        sql<number>`(count(*) filter (where ${unconfirmedScan}))::int`.as(
          "unconfirmed_scans",
        ),
      waitingImages:
        sql<number>`(count(*) filter (where ${unconfirmedScan} or ${exists(pendingOfImage)}))::int`.as(
          "waiting_images",
        ),
      filename: sql<
        string | null
      >`min(${imageFilename(changesetImages.imageId, modelId)})`.as("filename"),
    })
    .from(changesetImages)
    .leftJoin(
      annotations,
      and(
        eq(annotations.imageId, changesetImages.imageId),
        eq(annotations.modelId, modelId),
      ),
    )
    .groupBy(changesetImages.changesetId)
    .as("image_stats");
  const needsCheck = sql`(${changesetOps.op}->>'type' = 'flag' or coalesce((${changesetOps.op}->>'uncertain')::boolean, false) or ${changesetOps.conflict} is not null)`;
  const counted = (status: string, extra = sql`true`) =>
    sql<number>`(count(*) filter (where ${changesetOps.status} = ${status} and ${extra}))::int`;
  const opStats = db
    .select({
      changesetId: changesetOps.changesetId,
      ops: sql<number>`count(*)::int`.as("ops"),
      pending: counted("pending").as("pending"),
      pendingCheck: counted("pending", needsCheck).as("pending_check"),
      applied: counted("applied").as("applied"),
      rejected: counted("rejected").as("rejected"),
      reverted: counted("reverted").as("reverted"),
    })
    .from(changesetOps)
    .groupBy(changesetOps.changesetId)
    .as("op_stats");
  const rows = await db
    .select({
      batch: batches,
      images: sql<number>`coalesce(${imageStats.images}, 0)`,
      valImages: sql<number>`coalesce(${imageStats.valImages}, 0)`,
      initial: sql<boolean>`coalesce(${imageStats.initial}, false)`,
      unconfirmedScans: sql<number>`coalesce(${imageStats.unconfirmedScans}, 0)`,
      waitingImages: sql<number>`coalesce(${imageStats.waitingImages}, 0)`,
      filename: imageStats.filename,
      ops: sql<number>`coalesce(${opStats.ops}, 0)`,
      pending: sql<number>`coalesce(${opStats.pending}, 0)`,
      pendingCheck: sql<number>`coalesce(${opStats.pendingCheck}, 0)`,
      applied: sql<number>`coalesce(${opStats.applied}, 0)`,
      rejected: sql<number>`coalesce(${opStats.rejected}, 0)`,
      reverted: sql<number>`coalesce(${opStats.reverted}, 0)`,
    })
    .from(batches)
    .leftJoin(imageStats, eq(imageStats.changesetId, batches.id))
    .leftJoin(opStats, eq(opStats.changesetId, batches.id))
    .where(and(eq(batches.modelId, modelId), eq(batches.frozen, true)))
    .orderBy(desc(batches.createdAt), desc(batches.id));
  return rows.map(({ batch, ...stats }) => ({
    ...batch,
    ...stats,
    createdAt: batch.createdAt.toISOString(),
    images: Number(stats.images),
    valImages: Number(stats.valImages),
    unconfirmedScans: Number(stats.unconfirmedScans),
    waitingImages: Number(stats.waitingImages),
    ops: Number(stats.ops),
    pending: Number(stats.pending),
    pendingCheck: Number(stats.pendingCheck),
    applied: Number(stats.applied),
    rejected: Number(stats.rejected),
    reverted: Number(stats.reverted),
  }));
}
/**
 * A batch's images, each with its coverage, whether that coverage came from
 * this batch and its filename (`imageFilename`), and its operations in order.
 */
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
      filename: imageFilename(changesetImages.imageId, batch.modelId),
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
async function changesetMemberships(
  batch: typeof batches.$inferSelect,
  db: Executor,
) {
  const { id } = batch;
  return db
    .select({
      imageId: datasetImages.imageId,
      datasetId: datasets.id,
      name: datasets.name,
      split: datasetImages.split,
      filename: datasetImages.filename,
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
}
/**
 * A batch for review: its images, each under the filename it goes by (its
 * identifier when none holds it), its operations, the datasets and
 * observations its images belong to, and the receipts of its decisions.
 */
export async function changesetDetail(id: string, db: Executor) {
  const batch = await requireBatch(id, db);
  const items = await changesetItems(batch, db);
  const images = items.images.map((image) => ({
    ...image,
    filename: image.filename ?? identifierLabel(image.imageId),
  }));
  const { ops } = items;
  const memberships = await changesetMemberships(batch, db);
  const cell = experimentObservationImages,
    obs = experimentObservations;
  const cells = await db
    .select({
      imageId: cell.imageId,
      experiment: cell.experimentId,
      unit: cell.unitId,
      observation: cell.observationId,
      filename: cell.filename,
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
