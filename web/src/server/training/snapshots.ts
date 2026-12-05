import { and, asc, eq, inArray } from "drizzle-orm";

import type { ModelArea } from "../../domain/models/area";
import type { Model } from "../../domain/models/schema";
import { TrainingRunConflictError } from "../../domain/training/errors";
import {
  type DatasetSnapshot,
  datasetSnapshotSchema,
  IMAGE_SPLITS,
  type ImageSplit,
  MIN_SNAPSHOT_IMAGES,
} from "../../domain/training/schema";
import type { AttemptOwner } from "../../domain/workers/schema";
import { listReviewedRecords, type ReviewedRecord } from "../corpus/public";
import { type Executor, snapshot } from "../infra/db/client";
import {
  datasetSnapshotImages,
  datasetSnapshots,
  images,
  modelSamples,
} from "../infra/db/schema";
import { contentDigest, documentDigest } from "../infra/digest";
import { requireOwnedRunningRun, requireTrainingRun } from "./runs-access";

// Preserve prior split assignments across snapshots and ensure both train and val are non-empty.
async function assignSplits(
  modelId: string,
  reviewed: ReviewedRecord[],
  db: Executor,
): Promise<Map<string, ImageSplit>> {
  const splits = new Map<string, ImageSplit>();
  const assignedNow: ReviewedRecord[] = [];
  for (const record of reviewed) {
    if (record.split) {
      splits.set(record.digest, record.split);
      continue;
    }
    const bucket =
      Number.parseInt(contentDigest(record.digest).slice(0, 8), 16) /
      0xffffffff;
    splits.set(record.digest, bucket < 0.2 ? "val" : "train");
    assignedNow.push(record);
  }
  const extreme = (direction: 1 | -1) =>
    [...assignedNow].sort(
      (a, b) =>
        direction *
        contentDigest(a.digest).localeCompare(contentDigest(b.digest)),
    )[0];
  for (const split of ["val", "train"] as const) {
    if ([...splits.values()].includes(split)) continue;
    const record = extreme(split === "val" ? 1 : -1);
    if (!record) {
      throw new TrainingRunConflictError(
        `Stable split has no ${split === "val" ? "validation" : "training"} image; add another reviewed image`,
      );
    }
    splits.set(record.digest, split);
  }
  for (const split of IMAGE_SPLITS) {
    const digests = assignedNow
      .filter((record) => splits.get(record.digest) === split)
      .map((record) => record.digest);
    if (digests.length === 0) continue;
    await db
      .update(modelSamples)
      .set({ split })
      .where(
        and(
          eq(modelSamples.modelId, modelId),
          inArray(modelSamples.imageId, digests),
        ),
      );
  }
  return splits;
}

async function snapshotImages(snapshotId: string, db: Executor) {
  return db
    .select({
      digest: datasetSnapshotImages.imageId,
      width: images.width,
      height: images.height,
      split: datasetSnapshotImages.split,
      coverage: datasetSnapshotImages.coverage,
      annotation: datasetSnapshotImages.annotation,
    })
    .from(datasetSnapshotImages)
    .innerJoin(images, eq(images.id, datasetSnapshotImages.imageId))
    .where(eq(datasetSnapshotImages.snapshotId, snapshotId))
    .orderBy(asc(datasetSnapshotImages.imageId));
}

export async function readDatasetSnapshot(
  snapshotId: string,
  db: Executor,
): Promise<DatasetSnapshot | null> {
  const [row] = await db
    .select()
    .from(datasetSnapshots)
    .where(eq(datasetSnapshots.id, snapshotId));
  if (!row) return null;
  return datasetSnapshotSchema.parse({
    schemaVersion: 1,
    id: row.id,
    modelId: row.modelId,
    classes: row.classes,
    area: row.area,
    createdAt: row.createdAt.toISOString(),
    images: await snapshotImages(snapshotId, db),
  });
}

export async function readSnapshotTask(
  snapshotId: string,
  db: Executor,
): Promise<{ classes: string[]; area: ModelArea }> {
  const [row] = await db
    .select({ classes: datasetSnapshots.classes, area: datasetSnapshots.area })
    .from(datasetSnapshots)
    .where(eq(datasetSnapshots.id, snapshotId));
  if (!row) throw new Error(`Missing datasetSnapshots row: ${snapshotId}`);
  return row;
}

/** Creates or reuses a content-addressed snapshot; snapshot rows reference images directly to root their blobs against GC. */
export async function createDatasetSnapshot(
  { id: modelId, classes, area }: Pick<Model, "id" | "classes" | "area">,
  tagIds: string[],
  at: Date,
  db: Executor,
): Promise<DatasetSnapshot> {
  const reviewed = await listReviewedRecords(modelId, db, tagIds);
  if (reviewed.length < MIN_SNAPSHOT_IMAGES) {
    throw new TrainingRunConflictError(
      `Training requires at least ${MIN_SNAPSHOT_IMAGES} reviewed images`,
    );
  }
  const splits = await assignSplits(modelId, reviewed, db);
  const members = reviewed
    .map(({ digest, annotation, dish }) => {
      const split = splits.get(digest);
      if (!split) throw new Error(`Image ${digest} has no split`);
      const coverage = area === "dish" ? dish.coverage : null;
      return { digest, split, coverage, annotation };
    })
    .sort((a, b) => a.digest.localeCompare(b.digest));
  const snapshotId = `snapshot-${documentDigest({ modelId, classes, area, members })}`;
  const existing = await readDatasetSnapshot(snapshotId, db);
  if (existing) return existing;
  await db.insert(datasetSnapshots).values({
    id: snapshotId,
    modelId,
    classes,
    area,
    createdAt: at,
  });
  await db.insert(datasetSnapshotImages).values(
    members.map(({ digest, split, coverage, annotation }) => ({
      snapshotId,
      modelId,
      imageId: digest,
      split,
      coverage,
      annotation,
    })),
  );
  const fallbacks =
    area === "dish"
      ? reviewed.flatMap(({ digest, dish }) =>
          dish.fallback ? [{ imageId: digest, reason: dish.fallback }] : [],
        )
      : [];
  if (fallbacks.length)
    console.info(
      `${JSON.stringify({
        event: "training-snapshot.full-image-coverage",
        snapshotId,
        images: fallbacks,
      })}\n`,
    );
  return requireSnapshot(snapshotId, db);
}

export async function snapshotForRun(runId: string, owner: AttemptOwner) {
  return snapshot(async (db) => {
    const stored = await requireTrainingRun(runId, db);
    const run = await requireOwnedRunningRun(stored, owner, db);
    return requireSnapshot(run.datasetSnapshotId, db);
  });
}

async function requireSnapshot(
  snapshotId: string,
  db: Executor,
): Promise<DatasetSnapshot> {
  const snapshot = await readDatasetSnapshot(snapshotId, db);
  if (!snapshot) throw new Error(`Missing datasetSnapshots row: ${snapshotId}`);
  return snapshot;
}
