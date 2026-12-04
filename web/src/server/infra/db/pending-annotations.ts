import { and, asc, desc, eq, type SQLWrapper, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { AnnotationRef } from "../../../domain/annotation/schema";
import type { Executor } from "./client";
import {
  annotationChangesets as batches,
  changesetImages,
  changesetOps,
  datasetImages,
  datasets,
} from "./schema";

export function validationImage(
  imageId: SQLWrapper,
  modelId: SQLWrapper | string,
) {
  const membership = alias(datasetImages, "val_membership");
  const dataset = alias(datasets, "val_dataset");
  return sql<boolean>`exists (select 1 from ${datasetImages} as ${membership}
    join ${datasets} as ${dataset} on ${dataset.id} = ${membership.datasetId}
    where ${membership.imageId} = ${imageId} and ${membership.split} = 'val'
      and ${dataset.modelId} = ${modelId})`;
}

export function pendingImageStats(
  imageId: SQLWrapper,
  modelId: SQLWrapper | string,
) {
  const batch = alias(batches, "pending_batch");
  const member = alias(changesetImages, "pending_member");
  const op = alias(changesetOps, "pending_op");
  const memberships = sql`
    from ${changesetImages} as ${member}
    join ${batches} as ${batch} on ${batch.id} = ${member.changesetId}`;
  const matches = sql`${member.imageId} = ${imageId} and ${batch.modelId} = ${modelId} and ${batch.frozen}`;
  const pendingOps = sql`${memberships}
    join ${changesetOps} as ${op} on ${op.changesetId} = ${member.changesetId}
      and ${op.imageId} = ${member.imageId} and ${op.status} = 'pending'
    where ${matches}`;
  const hasPendingScan = sql<boolean>`exists (select 1 ${memberships}
    where ${matches} and ${member.fullScan} and ${member.scanStatus} = 'pending')`;
  return {
    pendingOpCount: sql<number>`(select count(*)::int ${pendingOps})`,
    hasPendingScan,
    hasPendingAi: sql<boolean>`(exists (select 1 ${pendingOps}) or ${hasPendingScan})`,
    needsCheck: sql<number>`(select count(*)::int ${pendingOps}
      and (${op.op}->>'type' = 'flag' or (${op.op}->>'uncertain')::boolean or ${op.conflict} is not null))`,
  };
}

export async function pendingImageOps(ref: AnnotationRef, db: Executor) {
  return db
    .select({
      id: changesetOps.id,
      changesetId: batches.id,
      changesetTitle: batches.title,
      fullScan: changesetImages.fullScan,
      op: changesetOps.op,
      delta: changesetOps.delta,
      conflict: changesetOps.conflict,
      createdAt: batches.createdAt,
    })
    .from(changesetOps)
    .innerJoin(
      changesetImages,
      and(
        eq(changesetImages.changesetId, changesetOps.changesetId),
        eq(changesetImages.imageId, changesetOps.imageId),
      ),
    )
    .innerJoin(batches, eq(batches.id, changesetImages.changesetId))
    .where(
      and(
        eq(changesetOps.imageId, ref.digest),
        eq(batches.modelId, ref.modelId),
        eq(batches.frozen, true),
        eq(changesetOps.status, "pending"),
      ),
    )
    .orderBy(
      asc(batches.createdAt),
      asc(batches.id),
      asc(changesetOps.position),
    );
}

export async function pendingImageScans(ref: AnnotationRef, db: Executor) {
  return db
    .select({
      changesetId: batches.id,
      baseRevisionId: changesetImages.baseRevisionId,
    })
    .from(changesetImages)
    .innerJoin(batches, eq(batches.id, changesetImages.changesetId))
    .where(
      and(
        eq(changesetImages.imageId, ref.digest),
        eq(batches.modelId, ref.modelId),
        eq(batches.frozen, true),
        eq(changesetImages.fullScan, true),
        eq(changesetImages.scanStatus, "pending"),
      ),
    )
    .orderBy(desc(batches.createdAt), desc(batches.id));
}

export async function pendingOutcome(ref: AnnotationRef, db: Executor) {
  const rows = await pendingImageOps(ref, db);
  return {
    remaining: rows.length,
    pendingIds: rows.map(({ id }) => id),
    hasPendingScan: (await pendingImageScans(ref, db)).length > 0,
  };
}
