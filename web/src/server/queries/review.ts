import type { AnnotationRef } from "../../domain/annotation/schema";
import { listAnnotationRevisions, revisionAt } from "../annotations/public";
import { snapshot } from "../infra/db/client";

export function annotationHistory(ref: AnnotationRef) {
  return snapshot((db) => listAnnotationRevisions(ref, db));
}
export function annotationRevision(ref: AnnotationRef, revisionId: string) {
  return snapshot((db) => revisionAt(ref, revisionId, db));
}
