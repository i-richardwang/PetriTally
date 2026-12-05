import { createHash } from "node:crypto";

import { eq, lt } from "drizzle-orm";

import type { ModelBundle } from "../../domain/models/bundle";
import { classesAmong } from "../../domain/models/classes";
import {
  ModelPublicationInvalidError,
  ModelUploadNotFoundError,
  ModelVersionNotFoundError,
} from "../../domain/models/errors";
import {
  type ModelVersion,
  modelVersionSchema,
} from "../../domain/models/schema";
import { canonicalJson } from "../../lib/json/canonical";
import {
  openBlob,
  putImmutableBlob,
  readBlob,
  removeBlob,
} from "../infra/blobs/store";
import {
  database,
  type Executor,
  operationTime,
  transaction,
} from "../infra/db/client";
import { modelUploads, modelVersions } from "../infra/db/schema";
import { contentDigest, documentDigest } from "../infra/digest";
import { lockOfflineRecord } from "./offline-record";
import {
  readModelVersion,
  registerModelVersion,
  requireModel,
} from "./registry";

function modelBundleVersionId(
  modelId: string,
  bundle: ModelBundle,
  source: ModelVersion["source"],
): string {
  return `version-${documentDigest({ modelId, bundle, source })}`;
}

const UPLOAD_LIFETIME = 24 * 60 * 60 * 1000;

function bundleDigest(bundle: ModelBundle): string {
  return documentDigest(bundle);
}

export function artifactDigest(
  weights: Uint8Array,
  inference: ModelBundle["inference"],
): string {
  return createHash("sha256")
    .update(weights)
    .update("\0")
    .update(canonicalJson(inference))
    .digest("hex");
}

export async function prepareModelUpload(modelId: string, bundle: ModelBundle) {
  const { selectedEpoch } = bundle.provenance;
  if (
    selectedEpoch !== null &&
    selectedEpoch > bundle.training.parameters.epochs
  )
    throw new ModelPublicationInvalidError(
      "Selected epoch exceeds the planned training length",
    );
  const db = await database();
  const model = await requireModel(modelId, db);
  if (!classesAmong(bundle.classes, model.classes))
    throw new ModelPublicationInvalidError(
      "Bundle classes must be the model's, in the model's order",
    );
  const uploadId = `upload-${documentDigest({ modelId, bundle })}`;
  const at = await operationTime(db);
  const expiresAt = new Date(at.getTime() + UPLOAD_LIFETIME);
  await db
    .insert(modelUploads)
    .values({
      id: uploadId,
      modelId,
      bundle,
      weightsKey: `model-artifacts/${uploadId}/${bundle.weights.digest}`,
      expiresAt,
    })
    .onConflictDoUpdate({ target: modelUploads.id, set: { expiresAt } });
  return {
    uploadId,
    uploadPath: `/api/agent/model-uploads/${uploadId}/weights`,
    expiresAt: expiresAt.toISOString(),
  };
}

// Lock only the upload reservation, never the training run.
export async function uploadModelWeights(
  uploadId: string,
  weights: Uint8Array,
): Promise<void> {
  await transaction(async (db) => {
    const at = await operationTime(db);
    const row = await requireUpload(uploadId, at, db);
    if (
      weights.byteLength !== row.bundle.weights.bytes ||
      contentDigest(weights) !== row.bundle.weights.digest
    )
      throw new ModelPublicationInvalidError(
        "Weights differ from the bundle digest or size",
      );
    await putImmutableBlob(row.weightsKey, weights);
    await db
      .update(modelUploads)
      .set({ artifactDigest: artifactDigest(weights, row.bundle.inference) })
      .where(eq(modelUploads.id, uploadId));
  });
}

async function requireUpload(id: string, at: Date, db: Executor) {
  const [row] = await db
    .select()
    .from(modelUploads)
    .where(eq(modelUploads.id, id))
    .for("update");
  if (!row) throw new ModelUploadNotFoundError(`Unknown model upload: ${id}`);
  if (!row.versionId && row.expiresAt <= at)
    throw new ModelPublicationInvalidError(
      "Upload expired; prepare the bundle again",
    );
  return row;
}

/** Register the uploaded weights and their offline training record in the same transaction. */
export async function registerUploadedModel(
  uploadId: string,
  runId: string | undefined,
  at: Date,
  db: Executor,
): Promise<ModelVersion> {
  const row = await requireUpload(uploadId, at, db);
  if (row.versionId) {
    const registered = await readModelVersion(row.versionId, db);
    if (registered) return registered;
  }
  const origin: ModelVersion["source"] = {
    kind: "import",
    bundleDigest: bundleDigest(row.bundle),
    provenance: row.bundle.provenance,
  };
  const id = modelBundleVersionId(row.modelId, row.bundle, origin);
  const existing = await readModelVersion(id, db);
  if (existing) {
    await db
      .update(modelUploads)
      .set({ versionId: id })
      .where(eq(modelUploads.id, uploadId));
    return existing;
  }
  let digest = row.artifactDigest;
  if (!digest) {
    const weights = await readBlob(row.weightsKey);
    if (
      !weights ||
      weights.byteLength !== row.bundle.weights.bytes ||
      contentDigest(weights) !== row.bundle.weights.digest
    )
      throw new ModelPublicationInvalidError(
        "Upload weights before registering the version",
      );
    digest = artifactDigest(weights, row.bundle.inference);
  }
  const record = await lockOfflineRecord(
    row.modelId,
    runId ?? `train-${contentDigest(id)}`,
    { recipe: row.bundle.training, corpus: row.bundle.provenance.corpus },
    at,
    db,
  );
  const version = await registerModelVersion(
    modelVersionSchema.parse({
      id,
      modelId: row.modelId,
      classes: row.bundle.classes,
      createdAt: at.toISOString(),
      source: origin,
      artifact: {
        kind: "ultralytics",
        digest,
        weights: row.bundle.weights,
        inference: row.bundle.inference,
        validation: row.bundle.validation,
        training: row.bundle.training,
      },
    }),
    db,
    {
      trainingRecordId: record.id,
      weightsKey: row.weightsKey,
      selectedEpoch: row.bundle.provenance.selectedEpoch,
    },
  );
  await db
    .update(modelUploads)
    .set({ versionId: id })
    .where(eq(modelUploads.id, uploadId));
  return version;
}

export async function openModelWeights(versionId: string) {
  const db = await database();
  const [row] = await db
    .select()
    .from(modelVersions)
    .where(eq(modelVersions.id, versionId));
  if (!row)
    throw new ModelVersionNotFoundError(`Unknown model version: ${versionId}`);
  if (!row.weightsKey || !row.artifact)
    throw new ModelPublicationInvalidError(
      "Version has no downloadable weights",
    );
  const blob = await openBlob(row.weightsKey);
  if (!blob || blob.size !== row.artifact.weights.bytes)
    throw new Error("Published model weights are missing or corrupt");
  return blob;
}

/** Reservation locks serialize GC with upload/registration; registered weights stay rooted by model_versions. */
export async function collectUnreferencedModelWeights(): Promise<string[]> {
  const db = await database();
  const at = await operationTime(db);
  const expired = await db
    .select({ id: modelUploads.id })
    .from(modelUploads)
    .where(lt(modelUploads.expiresAt, at));
  const removed: string[] = [];
  for (const { id } of expired)
    await transaction(async (db) => {
      const at = await operationTime(db);
      const [row] = await db
        .select()
        .from(modelUploads)
        .where(eq(modelUploads.id, id))
        .for("update");
      if (!row || row.expiresAt > at) return;
      const [root] = await db
        .select({ id: modelVersions.id })
        .from(modelVersions)
        .where(eq(modelVersions.weightsKey, row.weightsKey))
        .limit(1);
      if (!root) {
        await removeBlob(row.weightsKey);
        removed.push(row.weightsKey);
      }
      await db.delete(modelUploads).where(eq(modelUploads.id, id));
    });
  return removed;
}
