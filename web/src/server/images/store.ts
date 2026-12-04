import { eq } from "drizzle-orm";

import { MAX_IMAGE_BYTES } from "../../domain/images/canonical";
import type { DishAnalysis } from "../../domain/images/coverage";
import { ImageSourceInvalidError } from "../../domain/images/errors";
import { createSingleFlight } from "../../lib/async/work";
import { putImmutableBlob } from "../infra/blobs/store";
import {
  database,
  type Executor,
  operationTime,
  transaction,
} from "../infra/db/client";
import { images } from "../infra/db/schema";
import { contentDigest } from "../infra/digest";
import { analyzeImage } from "./analysis";
import { DISH_RECIPE_ID } from "./dish-recipe";
import {
  type CanonicalImage,
  canonicalImageSize,
  canonicalize,
} from "./ingest";
import { imageBlobKey } from "./keys";
import { lockImage } from "./lock";
import { prepareImagePreview } from "./preview";

interface StoredImage {
  digest: string;
  width: number;
  height: number;
  bytes: number;
}

function assertStorable(bytes: Uint8Array): void {
  if (bytes.byteLength === 0)
    throw new ImageSourceInvalidError("The image is empty");
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ImageSourceInvalidError(
      `The image exceeds ${MAX_IMAGE_BYTES / (1024 * 1024)} MiB`,
    );
  }
}

// Coordinated with GC via lockImage: immutable blobs must be written before the DB row roots them.
async function recordImage(
  image: CanonicalImage,
  analysis: DishAnalysis | null,
  attempted: boolean,
  db: Executor,
): Promise<StoredImage> {
  const { digest, bytes, width, height } = image;
  await lockImage(digest, db);
  const receivedAt = await operationTime(db);
  const attemptedAt = attempted ? receivedAt : null;
  await db
    .insert(images)
    .values({
      id: digest,
      width,
      height,
      bytes: bytes.byteLength,
      dishAnalysis: analysis,
      dishAnalysisAttemptedAt: attemptedAt,
      receivedAt,
    })
    .onConflictDoUpdate({
      target: images.id,
      set: {
        receivedAt,
        ...(analysis ? { dishAnalysis: analysis } : {}),
        ...(attemptedAt ? { dishAnalysisAttemptedAt: attemptedAt } : {}),
      },
    });
  await putImmutableBlob(imageBlobKey(digest), bytes);
  return { digest, width, height, bytes: bytes.byteLength };
}

export async function storeImage(source: Uint8Array): Promise<StoredImage> {
  assertStorable(source);
  const image = await canonicalize(source);
  assertStorable(image.bytes);
  return store(image);
}

/** Stores pre-canonicalized bytes untouched to preserve digest identity across workbenches. */
export async function storeCanonicalImage(
  digest: string,
  bytes: Uint8Array,
): Promise<StoredImage> {
  assertStorable(bytes);
  if (contentDigest(bytes) !== digest) {
    throw new ImageSourceInvalidError(`The bytes do not hash to ${digest}`);
  }
  const { width, height } = await canonicalImageSize(bytes);
  return store({ digest, bytes, width, height });
}

const storing = createSingleFlight<StoredImage>();

// Reuse completed dish analysis on duplicate uploads, including negative (no-candidate) results.
function store(image: CanonicalImage): Promise<StoredImage> {
  return storing(image.digest, async () => {
    const [existing] = await (
      await database()
    )
      .select({ analysis: images.dishAnalysis })
      .from(images)
      .where(eq(images.id, image.digest));
    const current = existing?.analysis?.recipe === DISH_RECIPE_ID;
    const analysis = current ? existing.analysis : await analyzeImage(image);
    const stored = await transaction((db) =>
      recordImage(image, analysis, !current, db),
    );
    await prepareImagePreview(image.digest);
    return stored;
  });
}
