import type { AnnotationDocument } from "../../domain/annotation/schema";
import type { DatasetTrainingReadiness } from "../../domain/datasets/read-model";
import type { Dataset } from "../../domain/datasets/schema";
import type { TrainingRun } from "../../domain/training/schema";
import { canonicalJson } from "../../lib/json/canonical";
import type { ImageRecord } from "../datasets/public";
import type { Executor } from "../infra/db/client";
import {
  activeTrainingRun,
  latestTrainingRun,
  readDatasetSnapshot,
} from "../training/public";
import { listTrainingWorkerOverviews } from "./list-training-worker-overviews";

async function reviewedSinceLastRun(
  records: ImageRecord[],
  latest: TrainingRun | null,
  db: Executor,
): Promise<number> {
  const snapshot = latest
    ? await readDatasetSnapshot(latest.datasetSnapshotId, db)
    : null;
  const trained = new Map(
    snapshot?.images.map((image) => [image.digest, boxes(image.annotation)]) ??
      [],
  );
  return records.filter(
    ({ image, annotation, complete }) =>
      complete &&
      annotation !== null &&
      trained.get(image.digest) !== boxes(annotation),
  ).length;
}

function boxes(annotation: AnnotationDocument): string {
  return canonicalJson(
    annotation.instances.map(({ id, class: className, bbox }) => [
      id,
      className,
      bbox.x,
      bbox.y,
      bbox.width,
      bbox.height,
    ]),
  );
}

export async function datasetTrainingReadiness(
  dataset: Dataset,
  records: ImageRecord[],
  user: string,
  at: Date,
  db: Executor,
): Promise<DatasetTrainingReadiness> {
  const [active, latest] = await Promise.all([
    activeTrainingRun(dataset.modelId, db),
    latestTrainingRun(dataset.id, db),
  ]);
  return {
    active,
    workers: await listTrainingWorkerOverviews(user, at, db),
    reviewedSinceLastRun: await reviewedSinceLastRun(records, latest, db),
  };
}
