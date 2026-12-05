import { and, eq, inArray } from "drizzle-orm";

import type { ImageRef } from "../../domain/images/schema";
import type {
  UnclearCleared,
  UnclearMarked,
} from "../../domain/images/unclear";
import { type Executor, inTransaction } from "../infra/db/client";
import { images } from "../infra/db/schema";
import { lockImage } from "./lock";
import { requireStoredImage } from "./records";

export async function markImageUnclear(
  { digest }: ImageRef,
  db?: Executor,
): Promise<UnclearMarked> {
  return inTransaction(db, async (db) => {
    await lockImage(digest, db);
    await requireStoredImage(digest, db);
    const added = await db
      .update(images)
      .set({ unclear: true })
      .where(and(eq(images.id, digest), eq(images.unclear, false)))
      .returning({ imageId: images.id });
    return { digest, marked: added.length > 0 };
  });
}

/** Caller must lock and verify all image digests before calling. */
export async function markImagesUnclear(
  digests: readonly string[],
  db: Executor,
): Promise<void> {
  if (!digests.length) return;
  await db
    .update(images)
    .set({ unclear: true })
    .where(inArray(images.id, digests));
}

export async function clearImageUnclear(
  { digest }: ImageRef,
  db?: Executor,
): Promise<UnclearCleared> {
  return inTransaction(db, async (db) => {
    await lockImage(digest, db);
    await requireStoredImage(digest, db);
    const removed = await db
      .update(images)
      .set({ unclear: false })
      .where(and(eq(images.id, digest), eq(images.unclear, true)))
      .returning({ imageId: images.id });
    return { digest, cleared: removed.length > 0 };
  });
}
