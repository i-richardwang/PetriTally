import { and, eq, isNotNull, sql } from "drizzle-orm";

import type { AnnotationDocument } from "../../domain/annotation/schema";
import type { SampleOverview } from "../../domain/corpus/read-model";
import type { DetectionResult } from "../../domain/detection/schema";
import {
  type DishCoverageResolution,
  markedUnclear,
  resolveDishCoverage,
} from "../images/public";
import { currentVersion } from "../inference/public";
import { database, type Executor } from "../infra/db/client";
import { images, modelSamples, modelSampleTagItems } from "../infra/db/schema";
import { imageDetection, imageReadings } from "../readings/public";
import { sampleOrder, trainedWith, withTags } from "./samples";

interface ImageRecord {
  image: {
    digest: string;
    filename: string;
    width: number;
    height: number;
    bytes: number;
    split: typeof modelSamples.$inferSelect.split;
    splitLocked: boolean;
    tags: string[];
  };
  complete: boolean;
  modelId: string;
  detection: DetectionResult | null;
  pendingAiCount: number;
  hasPendingScan: boolean;
  annotation: AnnotationDocument | null;
  dish: DishCoverageResolution;
  unclear: boolean;
}

export interface ReviewedRecord extends ImageRecord {
  annotation: AnnotationDocument;
}

export function summarizeSample(record: ImageRecord): SampleOverview {
  const { image, detection, annotation } = record;
  return {
    split: image.split,
    splitLocked: image.splitLocked,
    tags: image.tags,
    dish: record.dish.coverage !== null,
    digest: image.digest,
    filename: image.filename,
    detectionCount: detection?.instances.length ?? null,
    state: annotation
      ? record.complete
        ? "reviewed"
        : "draft"
      : detection
        ? "detected"
        : "unread",
    pendingAiCount: record.pendingAiCount,
    hasPendingScan: record.hasPendingScan,
    hasPendingAi: record.pendingAiCount > 0 || record.hasPendingScan,
    pendingAiInitial: !annotation && record.hasPendingScan,
    reviewCount: record.complete
      ? (annotation?.instances.length ?? null)
      : null,
    draftCount: record.complete ? null : (annotation?.instances.length ?? null),
    quality: detection?.quality ?? null,
    unclear: record.unclear,
  };
}

function recordQuery(db: Executor) {
  const readings = imageReadings({
    imageId: modelSamples.imageId,
    modelId: modelSamples.modelId,
  });
  const detection = imageDetection({
    imageId: modelSamples.imageId,
    version: currentVersion(modelSamples.modelId),
  });
  return detection.join(
    readings.join(
      db
        .select({
          membership: modelSamples,
          splitLocked: trainedWith(modelSamples.modelId, modelSamples.imageId),
          tags: sql<
            string[]
          >`array(select ${modelSampleTagItems.tagId}::text from ${modelSampleTagItems} where ${modelSampleTagItems.modelId}=${modelSamples.modelId} and ${modelSampleTagItems.imageId}=${modelSamples.imageId} order by ${modelSampleTagItems.tagId})`,
          image: images,
          complete: readings.complete,
          modelId: modelSamples.modelId,
          detection: detection.detection,
          pendingAiCount: readings.pendingOpCount,
          hasPendingScan: readings.hasPendingScan,
          annotation: readings.annotation,
          unclear: markedUnclear(modelSamples.imageId),
        })
        .from(modelSamples)
        .innerJoin(images, eq(images.id, modelSamples.imageId))
        .$dynamic(),
    ),
  );
}

function toRecord(row: {
  membership: typeof modelSamples.$inferSelect;
  image: typeof images.$inferSelect;
  splitLocked: boolean;
  tags: string[];
  complete: boolean;
  modelId: string;
  detection: DetectionResult | null;
  pendingAiCount: number;
  hasPendingScan: boolean;
  annotation: AnnotationDocument | null;
  unclear: boolean;
}): ImageRecord {
  return {
    image: {
      digest: row.image.id,
      width: row.image.width,
      height: row.image.height,
      bytes: row.image.bytes,
      filename: row.membership.filename,
      split: row.membership.split,
      splitLocked: row.splitLocked,
      tags: row.tags,
    },
    complete: row.complete,
    modelId: row.modelId,
    detection: row.detection,
    pendingAiCount: row.pendingAiCount,
    hasPendingScan: row.hasPendingScan,
    annotation: row.annotation,
    dish: resolveDishCoverage(row.image),
    unclear: row.unclear,
  };
}

export async function listImageRecords(
  modelId: string,
  db?: Executor,
  tagIds?: string[],
): Promise<ImageRecord[]> {
  const rows = await recordQuery(db ?? (await database()))
    .where(and(eq(modelSamples.modelId, modelId), withTags(tagIds)))
    .orderBy(...sampleOrder());
  return rows.map(toRecord);
}

export async function listReviewedRecords(
  modelId: string,
  db: Executor,
  tagIds?: string[],
): Promise<ReviewedRecord[]> {
  const query = recordQuery(db)
    .where(({ annotation, complete }) =>
      and(
        eq(modelSamples.modelId, modelId),
        withTags(tagIds),
        isNotNull(annotation),
        eq(complete, true),
      ),
    )
    .orderBy(...sampleOrder());
  const rows = await query.for("share", { of: modelSamples });
  return rows
    .map(toRecord)
    .flatMap((record) =>
      record.annotation ? [{ ...record, annotation: record.annotation }] : [],
    );
}
