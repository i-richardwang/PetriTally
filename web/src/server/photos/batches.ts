/**
 * Lock order: images -> photo_batches -> photo_batch_photos.
 * Add/remove take FOR SHARE on the batch; deletion paths take FOR UPDATE.
 */
import { randomUUID } from "node:crypto";

import { and, asc, count, desc, eq, inArray, notExists } from "drizzle-orm";

import { ImageNotFoundError } from "../../domain/images/errors";
import { PhotoBatchNotFoundError } from "../../domain/photos/errors";
import type {
  PhotoBatchDetail,
  PhotoBatchOverview,
} from "../../domain/photos/read-model";
import type {
  BatchPhotoAddition,
  BatchPhotoRef,
  PhotoBatch,
  PhotoBatchRef,
  PhotoBatchRequest,
} from "../../domain/photos/schema";
import { lockImage } from "../images/public";
import {
  database,
  type Executor,
  operationTime,
  single,
  snapshot,
  transaction,
} from "../infra/db/client";
import { images, photoBatches, photoBatchPhotos } from "../infra/db/schema";

function toBatch(row: typeof photoBatches.$inferSelect): PhotoBatch {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
  };
}

function ownBatch(owner: string, batch: string) {
  return and(eq(photoBatches.id, batch), eq(photoBatches.ownerId, owner));
}

export async function createPhotoBatch(
  owner: string,
  { name }: PhotoBatchRequest,
): Promise<PhotoBatch> {
  return transaction(async (db) => {
    const rows = await db
      .insert(photoBatches)
      .values({
        id: randomUUID(),
        ownerId: owner,
        name,
        createdAt: await operationTime(db),
      })
      .returning();
    return toBatch(single(rows, "photo_batches"));
  });
}

export async function deletePhotoBatch(
  owner: string,
  { batch }: PhotoBatchRef,
): Promise<void> {
  const deleted = await (
    await database()
  )
    .delete(photoBatches)
    .where(ownBatch(owner, batch))
    .returning({ id: photoBatches.id });
  if (deleted.length === 0) {
    throw new PhotoBatchNotFoundError(`Unknown photo batch: ${batch}`);
  }
}

export async function addBatchPhoto(
  owner: string,
  { batch, digest, filename }: BatchPhotoAddition,
): Promise<void> {
  await transaction(async (db) => {
    await lockImage(digest, db);
    const [held] = await db
      .select({ id: photoBatches.id })
      .from(photoBatches)
      .where(ownBatch(owner, batch))
      .for("share");
    if (!held) {
      throw new PhotoBatchNotFoundError(`Unknown photo batch: ${batch}`);
    }
    const [stored] = await db
      .select({ id: images.id })
      .from(images)
      .where(eq(images.id, digest));
    if (!stored) throw new ImageNotFoundError(`Unknown image: ${digest}`);
    await db
      .insert(photoBatchPhotos)
      .values({ batchId: batch, imageId: digest, filename })
      .onConflictDoNothing();
  });
}

export async function removeBatchPhoto(
  owner: string,
  { batch, digest }: BatchPhotoRef,
): Promise<void> {
  await transaction(async (db) => {
    const [held] = await db
      .select({ id: photoBatches.id })
      .from(photoBatches)
      .where(ownBatch(owner, batch))
      .for("share");
    if (!held) {
      throw new PhotoBatchNotFoundError(`Unknown photo batch: ${batch}`);
    }
    await db
      .delete(photoBatchPhotos)
      .where(
        and(
          eq(photoBatchPhotos.batchId, batch),
          eq(photoBatchPhotos.imageId, digest),
        ),
      );
  });
}

/**
 * Removes newly placed images from all waiting batches and deletes any batch left empty.
 * Caller must hold image locks so concurrent additions cannot race with the emptiness check.
 */
export async function releasePlacedPhotos(
  digests: string[],
  db: Executor,
): Promise<void> {
  const waiting = await db
    .selectDistinct({ batchId: photoBatchPhotos.batchId })
    .from(photoBatchPhotos)
    .where(inArray(photoBatchPhotos.imageId, digests));
  if (waiting.length === 0) return;
  const batches = waiting.map((row) => row.batchId);
  await db
    .select({ id: photoBatches.id })
    .from(photoBatches)
    .where(inArray(photoBatches.id, batches))
    .orderBy(asc(photoBatches.id))
    .for("update");
  await db
    .delete(photoBatchPhotos)
    .where(inArray(photoBatchPhotos.imageId, digests));
  await db
    .delete(photoBatches)
    .where(
      and(
        inArray(photoBatches.id, batches),
        notExists(
          db
            .select({ imageId: photoBatchPhotos.imageId })
            .from(photoBatchPhotos)
            .where(eq(photoBatchPhotos.batchId, photoBatches.id)),
        ),
      ),
    );
}

export async function listPhotoBatchOverviews(
  owner: string,
): Promise<PhotoBatchOverview[]> {
  const rows = await (
    await database()
  )
    .select({
      batch: photoBatches,
      photoCount: count(photoBatchPhotos.imageId),
    })
    .from(photoBatches)
    .leftJoin(photoBatchPhotos, eq(photoBatchPhotos.batchId, photoBatches.id))
    .where(eq(photoBatches.ownerId, owner))
    .groupBy(photoBatches.id)
    .orderBy(desc(photoBatches.createdAt), asc(photoBatches.id));
  return rows.map((row) => ({
    ...toBatch(row.batch),
    photoCount: row.photoCount,
  }));
}

const byFilename = new Intl.Collator("en", { numeric: true });

export async function photoBatchDetail(
  owner: string,
  { batch }: PhotoBatchRef,
): Promise<PhotoBatchDetail | null> {
  return snapshot(async (db) => {
    const [row] = await db
      .select()
      .from(photoBatches)
      .where(ownBatch(owner, batch));
    if (!row) return null;
    const photos = await db
      .select({
        digest: images.id,
        filename: photoBatchPhotos.filename,
        width: images.width,
        height: images.height,
        bytes: images.bytes,
      })
      .from(photoBatchPhotos)
      .innerJoin(images, eq(images.id, photoBatchPhotos.imageId))
      .where(eq(photoBatchPhotos.batchId, batch));
    photos.sort(
      (a, b) =>
        byFilename.compare(a.filename, b.filename) ||
        (a.digest < b.digest ? -1 : 1),
    );
    return { batch: toBatch(row), photos };
  });
}
