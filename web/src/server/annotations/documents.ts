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
 * Stores the instances a reviewer decided on as the image's review for the model.
 * The document is composed here, on the stored image, so a review can only
 * ever describe the image it is addressed to. The base is those stored
 * instances at open, or null for a first review. Only that base can be replaced.
 * An ordinary save preserves the coverage read under the image lock, including
 * a concurrent confirmation. A first save is partial unless `complete: true`
 * explicitly confirms whole-image coverage. A confirmation also settles what
 * whole-image scans still propose for the image (`settleScannedProposals`).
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

/** Insert prevalidated reviews while the caller holds each image lock and has refused existing reviews. */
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
