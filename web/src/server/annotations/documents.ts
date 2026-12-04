import { diffBoxes } from "../../domain/annotation/changesets";
import { AnnotationConflictError } from "../../domain/annotation/errors";
import {
  type AnnotationDocument,
  type AnnotationInstance,
  type AnnotationRef,
  annotationSchema,
} from "../../domain/annotation/schema";
import { assertInstanceClasses } from "../../domain/models/classes";
import { canonicalJson } from "../../lib/json/canonical";
import { lockImage, requireStoredImage } from "../images/public";
import { type Executor, transaction } from "../infra/db/client";
import { requireModel } from "../models/public";
import { settleScannedProposals } from "./changesets";
import { canonical, writeRevision } from "./revisions";

/**
 * Optimistically replaces `base` (null for initial review) under the image lock.
 * Preserves existing `complete` status unless `complete: true` promotes it and settles pending full-scan proposals.
 */
export async function storeAnnotation(
  ref: AnnotationRef,
  instances: AnnotationInstance[],
  base: AnnotationInstance[] | null,
  actor = "workbench",
  complete?: true,
): Promise<AnnotationDocument> {
  return transaction(async (db) => {
    await lockImage(ref.digest, db);
    const current = await canonical(ref, db);
    if (
      canonicalJson(current?.document.instances ?? null) !== canonicalJson(base)
    ) {
      throw new AnnotationConflictError();
    }
    const image = await requireStoredImage(ref.digest, db);
    const model = await requireModel(ref.modelId, db);
    const document = annotationSchema.parse({
      schemaVersion: 1,
      image: { digest: ref.digest, width: image.width, height: image.height },
      instances,
    });
    assertInstanceClasses(model.classes, document.instances, "Annotation");
    const nextComplete = Boolean(complete || current?.complete);
    await writeRevision(
      db,
      ref,
      current,
      document,
      diffBoxes(base ?? [], document.instances),
      { actor, source: "human" },
      nextComplete,
    );
    if (complete) await settleScannedProposals(ref, actor, db);
    return document;
  });
}

/** Caller must hold each image lock and verify no annotations exist for these images. */
export async function insertImportedAnnotations(
  modelId: string,
  documents: readonly AnnotationDocument[],
  at: Date,
  db: Executor,
): Promise<void> {
  for (const document of documents) {
    await writeRevision(
      db,
      { modelId, digest: document.image.digest },
      null,
      document,
      diffBoxes([], document.instances),
      { actor: "dataset-import", source: "import" },
      true,
      at,
    );
  }
}
