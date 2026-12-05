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

function sampleProjection() {
  const readings = imageReadings({
    imageId: modelSamples.imageId,
    modelId: modelSamples.modelId,
  });
  const detection = imageDetection({
    imageId: modelSamples.imageId,
    version: currentVersion(modelSamples.modelId),
  });
  return {
    readings,
    detection,
    sampleFields: {
      splitLocked: trainedWith(modelSamples.modelId, modelSamples.imageId),
      tags: sql<
        string[]
      >`array(select ${modelSampleTagItems.tagId}::text from ${modelSampleTagItems} where ${modelSampleTagItems.modelId}=${modelSamples.modelId} and ${modelSampleTagItems.imageId}=${modelSamples.imageId} order by ${modelSampleTagItems.tagId})`,
    },
  };
}

function recordQuery(db: Executor) {
  const { readings, detection, sampleFields } = sampleProjection();
  return detection.join(
    readings.join(
      db
        .select({
          membership: modelSamples,
          ...sampleFields,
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

export async function listSampleOverviews(
  modelId: string,
  executor?: Executor,
  tagIds?: string[],
): Promise<SampleOverview[]> {
  const db = executor ?? (await database());
  const { readings, detection, sampleFields } = sampleProjection();
  const rows = await detection
    .join(
      readings.join(
        db
          .select({
            ...sampleFields,
            digest: modelSamples.imageId,
            filename: modelSamples.filename,
            split: modelSamples.split,
            width: images.width,
            height: images.height,
            dishAnalysis: images.dishAnalysis,
            complete: readings.complete,
            annotationCount: sql<
              number | null
            >`jsonb_array_length(${readings.annotation}->'instances')`,
            detectionCount: sql<
              number | null
            >`jsonb_array_length(${detection.detection}->'instances')`,
            quality: sql<
              SampleOverview["quality"]
            >`${detection.detection}->'quality'`,
            pendingAiCount: readings.pendingOpCount,
            hasPendingScan: readings.hasPendingScan,
            unclear: markedUnclear(modelSamples.imageId),
          })
          .from(modelSamples)
          .innerJoin(images, eq(images.id, modelSamples.imageId))
          .$dynamic(),
      ),
    )
    .where(and(eq(modelSamples.modelId, modelId), withTags(tagIds)))
    .orderBy(...sampleOrder());
  return rows.map(
    ({
      width,
      height,
      dishAnalysis,
      complete,
      annotationCount,
      ...sample
    }) => ({
      ...sample,
      dish:
        resolveDishCoverage({ width, height, dishAnalysis }).coverage !== null,
      state: complete
        ? "reviewed"
        : annotationCount !== null
          ? "draft"
          : sample.detectionCount !== null
            ? "detected"
            : "unread",
      reviewCount: complete ? annotationCount : null,
      draftCount: complete ? null : annotationCount,
      hasPendingAi: sample.pendingAiCount > 0 || sample.hasPendingScan,
      pendingAiInitial: annotationCount === null && sample.hasPendingScan,
    }),
  );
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
