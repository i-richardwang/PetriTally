import type { AnnotationRef } from "../../domain/annotation/schema";
import {
  changesetSummaries,
  changesetTask,
  listAnnotationRevisions,
  pendingImageQueue,
  revisionAt,
} from "../annotations/public";
import { snapshot } from "../infra/db/client";
import { requireModel } from "../models/public";

export function changesetList(modelId: string) {
  return snapshot(async (db) => ({
    model: await requireModel(modelId, db),
    batches: await changesetSummaries(modelId, db),
    images: await pendingImageQueue(modelId, db),
  }));
}

export function changesetForReview(modelId: string, id: string) {
  return snapshot(async (db) => {
    const model = await requireModel(modelId, db);
    const task = await changesetTask(modelId, id, db);
    return task ? { model, ...task } : null;
  });
}
export function annotationHistory(ref: AnnotationRef) {
  return snapshot((db) => listAnnotationRevisions(ref, db));
}
export function annotationRevision(ref: AnnotationRef, revisionId: string) {
  return snapshot((db) => revisionAt(ref, revisionId, db));
}
