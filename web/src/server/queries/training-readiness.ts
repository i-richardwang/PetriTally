import { and, eq, exists, gt, lte, notExists, or } from "drizzle-orm";

import type { TrainingReadiness } from "../../domain/corpus/read-model";
import type { Executor } from "../infra/db/client";
import {
  annotationRevisions,
  annotations,
  modelSamples,
} from "../infra/db/schema";
import { activeTrainingRun, latestTrainingRun } from "../training/public";
import { listTrainingWorkerOverviews } from "./list-training-worker-overviews";

export async function trainingReadiness(
  modelId: string,
  user: string,
  at: Date,
  db: Executor,
): Promise<TrainingReadiness> {
  const [active, latest, workers] = await Promise.all([
    activeTrainingRun(modelId, db),
    latestTrainingRun(modelId, db),
    listTrainingWorkerOverviews(user, at, db),
  ]);
  const cutoff = latest && new Date(latest.createdAt);
  const confirmedBefore =
    cutoff &&
    db
      .select({ id: annotationRevisions.id })
      .from(annotationRevisions)
      .where(
        and(
          eq(annotationRevisions.modelId, modelSamples.modelId),
          eq(annotationRevisions.imageId, modelSamples.imageId),
          eq(annotationRevisions.complete, true),
          lte(annotationRevisions.createdAt, cutoff),
        ),
      );
  const newlyConfirmed = await db.$count(
    modelSamples,
    and(
      eq(modelSamples.modelId, modelId),
      exists(
        db
          .select({ id: annotations.imageId })
          .from(annotations)
          .where(
            and(
              eq(annotations.modelId, modelSamples.modelId),
              eq(annotations.imageId, modelSamples.imageId),
              eq(annotations.complete, true),
            ),
          ),
      ),
      cutoff && confirmedBefore
        ? or(gt(modelSamples.addedAt, cutoff), notExists(confirmedBefore))
        : undefined,
    ),
  );
  return { active, workers, reviewedSinceLastRun: newlyConfirmed };
}
