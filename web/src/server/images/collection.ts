import { and, asc, eq, lte, sql } from "drizzle-orm";

import { imageDigestSchema } from "../../domain/images/schema";
import { listBlobs, removeBlob } from "../infra/blobs/store";
import { database, operationTime, transaction } from "../infra/db/client";
import {
  annotationRevisions,
  annotationRuns,
  annotations,
  changesetImages,
  datasetImages,
  datasetSnapshotImages,
  experimentObservationImages,
  images,
  photoBatchPhotos,
} from "../infra/db/schema";
import { imageBlobKey, imagePreviewKey, imageRegionsPrefix } from "./keys";
import { lockImage } from "./lock";

// Retention window for uploaded but unsubmitted images before GC.
const GRACE_PERIOD_MS = 24 * 60 * 60 * 1000;

function unclaimed() {
  return sql`not exists (select 1 from ${experimentObservationImages} where ${experimentObservationImages.imageId} = ${images.id})
    and not exists (select 1 from ${photoBatchPhotos} where ${photoBatchPhotos.imageId} = ${images.id})
    and not exists (select 1 from ${datasetImages} where ${datasetImages.imageId} = ${images.id})
    and not exists (select 1 from ${datasetSnapshotImages} where ${datasetSnapshotImages.imageId} = ${images.id})
    and not exists (select 1 from ${changesetImages} where ${changesetImages.imageId} = ${images.id})
    and not exists (select 1 from ${annotationRuns} where ${annotationRuns.imageId} = ${images.id})
    and not exists (select 1 from ${annotationRevisions} where ${annotationRevisions.imageId} = ${images.id})
    and not exists (select 1 from ${annotations} where ${annotations.imageId} = ${images.id})`;
}

// Delete DB rows first; immutable blobs are swept only after rows are durably absent.
async function forgetExpiredImages(now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - GRACE_PERIOD_MS);
  const candidates = await (
    await database()
  )
    .select({ id: images.id })
    .from(images)
    .where(and(lte(images.receivedAt, cutoff), unclaimed()))
    .orderBy(asc(images.receivedAt), asc(images.id));
  for (const { id } of candidates) {
    await transaction(async (db) => {
      await lockImage(id, db);
      await db
        .delete(images)
        .where(
          and(eq(images.id, id), lte(images.receivedAt, cutoff), unclaimed()),
        );
    });
  }
}

async function sweepImageBlobs(): Promise<string[]> {
  const objects = new Map<string, string[]>();
  const [sources, previews, regions] = await Promise.all([
    listBlobs("images/"),
    listBlobs("image-previews/"),
    listBlobs("image-regions/"),
  ]);
  for (const key of [...sources, ...previews, ...regions]) {
    const candidate = key.startsWith("image-regions/")
      ? key.split("/")[1]
      : key.split("/").at(-1);
    const parsed = imageDigestSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const digest = parsed.data;
    if (
      key !== imageBlobKey(digest) &&
      key !== imagePreviewKey(digest) &&
      !key.startsWith(imageRegionsPrefix(digest))
    )
      continue;
    const keys = objects.get(digest) ?? [];
    keys.push(key);
    objects.set(digest, keys);
  }
  const collected: string[] = [];
  for (const [digest, keys] of objects) {
    const removed = await transaction(async (db) => {
      await lockImage(digest, db);
      const [row] = await db
        .select({ id: images.id })
        .from(images)
        .where(eq(images.id, digest));
      if (row) return false;
      for (const key of keys) await removeBlob(key);
      return true;
    });
    if (removed) collected.push(digest);
  }
  return collected;
}

export async function collectImages(suppliedAt?: Date): Promise<string[]> {
  await forgetExpiredImages(await operationTime(await database(), suppliedAt));
  return sweepImageBlobs();
}
