import { and, eq, isNotNull } from "drizzle-orm";

import type { AnnotationDocument } from "../../domain/annotation/schema";
import type {
  DatasetImageOverview,
  DatasetOverview,
} from "../../domain/datasets/read-model";
import type { DatasetContents } from "../../domain/datasets/schema";
import type { DetectionResult } from "../../domain/detection/schema";
import {
  type DishCoverageResolution,
  markedUnclear,
  resolveDishCoverage,
} from "../images/public";
import { currentVersion } from "../inference/public";
import {
  database,
  type Executor,
  inSnapshot,
  snapshot,
} from "../infra/db/client";
import { datasetImages, datasets, images } from "../infra/db/schema";
import { imageDetection, imageReadings } from "../readings/public";
import {
  type DatasetImage,
  datasetMembershipOrder,
  listDatasets,
  listDatasetsForModel,
  type MembershipRow,
  readDataset,
  toDatasetImage,
} from "./datasets";

export interface ImageRecord {
  image: DatasetImage;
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

export function summarizeDatasetImage(
  record: ImageRecord,
): DatasetImageOverview {
  const { image, detection, annotation } = record;
  return {
    dataset: image.dataset,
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
    imageId: datasetImages.imageId,
    modelId: datasets.modelId,
  });
  const detection = imageDetection({
    imageId: datasetImages.imageId,
    version: currentVersion(datasets.modelId),
  });
  return detection.join(
    readings.join(
      db
        .select({
          membership: datasetImages,
          image: images,
          complete: readings.complete,
          modelId: datasets.modelId,
          detection: detection.detection,
          pendingAiCount: readings.pendingOpCount,
          hasPendingScan: readings.hasPendingScan,
          annotation: readings.annotation,
          unclear: markedUnclear(datasetImages.imageId),
        })
        .from(datasetImages)
        .innerJoin(images, eq(images.id, datasetImages.imageId))
        .innerJoin(datasets, eq(datasets.id, datasetImages.datasetId))
        .$dynamic(),
    ),
  );
}

function toRecord(
  row: MembershipRow & {
    complete: boolean;
    modelId: string;
    detection: DetectionResult | null;
    pendingAiCount: number;
    hasPendingScan: boolean;
    annotation: AnnotationDocument | null;
    unclear: boolean;
  },
): ImageRecord {
  return {
    image: toDatasetImage(row),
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
  datasetId: string,
  db?: Executor,
): Promise<ImageRecord[]> {
  const rows = await recordQuery(db ?? (await database()))
    .where(eq(datasetImages.datasetId, datasetId))
    .orderBy(...datasetMembershipOrder());
  return rows.map(toRecord);
}

export async function listReviewedRecords(
  datasetId: string,
  db: Executor,
): Promise<ReviewedRecord[]> {
  const query = recordQuery(db)
    .where(({ annotation, complete }) =>
      and(
        eq(datasetImages.datasetId, datasetId),
        isNotNull(annotation),
        eq(complete, true),
      ),
    )
    .orderBy(...datasetMembershipOrder());
  const rows = await query.for("share", { of: datasetImages });
  return rows
    .map(toRecord)
    .flatMap((record) =>
      record.annotation ? [{ ...record, annotation: record.annotation }] : [],
    );
}

export function countReviewedDatasetImages(records: ImageRecord[]): number {
  return records.filter(
    (record) => record.annotation !== null && record.complete,
  ).length;
}

export async function listDatasetOverviews(
  modelId?: string,
  db?: Executor,
): Promise<DatasetOverview[]> {
  return inSnapshot(db, async (db) => {
    const datasets = modelId
      ? await listDatasetsForModel(modelId, db)
      : await listDatasets(db);
    return Promise.all(
      datasets.map(async (dataset) => {
        const records = await listImageRecords(dataset.id, db);
        return {
          dataset,
          imageCount: records.length,
          reviewedCount: countReviewedDatasetImages(records),
        };
      }),
    );
  });
}

export async function readDatasetContents(
  datasetId: string,
): Promise<DatasetContents | null> {
  return snapshot(async (db) => {
    const dataset = await readDataset(datasetId, db);
    if (!dataset) return null;
    const records = await listImageRecords(datasetId, db);
    return {
      dataset,
      images: records.map(({ image, annotation, complete, unclear }) => ({
        digest: image.digest,
        filename: image.filename,
        reviewed: annotation !== null && complete === true,
        split: image.split,
        unclear,
      })),
    };
  });
}
