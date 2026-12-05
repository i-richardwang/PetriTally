import { and, eq, inArray, sql } from "drizzle-orm";

import {
  DatasetImportInvalidError,
  TagConflictError,
} from "../../domain/corpus/errors";
import {
  checkManifestImageCount,
  type DatasetManifest,
} from "../../domain/corpus/manifest";
import { classesAmong } from "../../domain/models/classes";
import { canonicalJson } from "../../lib/json/canonical";
import { insertImportedAnnotations } from "../annotations/public";
import { insertUnclearImages, lockImage } from "../images/public";
import {
  type Executor,
  operationTime,
  snapshot,
  transaction,
} from "../infra/db/client";
import {
  annotations,
  images,
  modelSamples,
  modelSampleTags,
  models,
} from "../infra/db/schema";
import { requireModel } from "../models/public";
import { listManifestRecords } from "./records";
import { insertLockedSamples, withTags } from "./samples";
import { insertModelTag, lockCorpus, resolveTags } from "./tags";

export async function readDatasetManifest(
  name: string,
): Promise<DatasetManifest | null> {
  return snapshot(async (db) => {
    const [model] = await db
      .select(manifestModel)
      .from(models)
      .where(eq(models.id, name));
    if (model) return buildManifest(model, undefined, db);
    const matches = await db
      .select({
        model: manifestModel,
        tag: { id: modelSampleTags.id, name: modelSampleTags.name },
      })
      .from(modelSampleTags)
      .innerJoin(models, eq(models.id, modelSampleTags.modelId))
      .where(sql`lower(${modelSampleTags.name})=lower(${name})`)
      .limit(2);
    if (matches.length > 1)
      throw new TagConflictError("Tag name occurs on multiple models");
    const match = matches[0];
    return match ? buildManifest(match.model, match.tag, db) : null;
  });
}
const manifestModel = {
  id: models.id,
  classes: models.classes,
  area: models.area,
};

export function corpusManifest(
  modelId: string,
  tagId?: string,
): Promise<DatasetManifest> {
  return snapshot(async (db) => {
    const model = await requireModel(modelId, db);
    const [tag] = await resolveTags(modelId, tagId ? [tagId] : [], db);
    return buildManifest(model, tag, db);
  });
}
async function buildManifest(
  model: DatasetManifest["model"],
  tag: { id: string; name: string } | undefined,
  db: Executor,
): Promise<DatasetManifest> {
  const ids = tag ? [tag.id] : [];
  checkManifestImageCount(
    await db.$count(
      modelSamples,
      and(eq(modelSamples.modelId, model.id), withTags(ids)),
    ),
  );
  return {
    schemaVersion: 1,
    dataset: tag?.name ?? model.id,
    model: { id: model.id, classes: model.classes, area: model.area },
    images: await listManifestRecords(model.id, db, ids, model.area),
  };
}

function listed(digests: string[]): string {
  return digests.join(", ");
}

/**
 * Additive-only import: rejects conflicting annotations, only adds `unclear` flags,
 * and ignores manifest detections, coverage, and model area in favor of local state.
 */
export async function importDataset(
  manifest: DatasetManifest,
  rejectExistingTag = false,
) {
  return transaction(async (db) => {
    const model = await lockCorpus(manifest.model.id, db);
    const addedAt = await operationTime(db);
    if (!classesAmong(manifest.model.classes, model.classes)) {
      throw new DatasetImportInvalidError(
        `Model ${model.id} has classes ${listed(model.classes)}, not ${listed(manifest.model.classes)}`,
      );
    }
    const isModelScope =
      manifest.dataset.toLowerCase() === model.id.toLowerCase();
    let tag = null;
    if (!isModelScope) {
      const [existing] = await db
        .select({ id: modelSampleTags.id })
        .from(modelSampleTags)
        .where(
          and(
            eq(modelSampleTags.modelId, model.id),
            sql`lower(${modelSampleTags.name})=lower(${manifest.dataset})`,
          ),
        );
      if (existing && rejectExistingTag)
        throw new TagConflictError("A tag with this name already exists");
      tag =
        existing ??
        (await insertModelTag(model.id, manifest.dataset, addedAt, db));
    }
    const digests = manifest.images.map((image) => image.digest).sort();
    for (const digest of digests) await lockImage(digest, db);
    const stored = new Map(
      digests.length === 0
        ? []
        : (
            await db
              .select({
                digest: images.id,
                width: images.width,
                height: images.height,
                bytes: images.bytes,
              })
              .from(images)
              .where(inArray(images.id, digests))
          ).map((image) => [image.digest, image]),
    );
    const missing = digests.filter((digest) => !stored.has(digest));
    if (missing.length > 0) {
      throw new DatasetImportInvalidError(
        `Images are not stored: ${listed(missing)}`,
      );
    }
    const mismatched = manifest.images.filter((image) => {
      const storedImage = stored.get(image.digest)!;
      return (
        storedImage.width !== image.width ||
        storedImage.height !== image.height ||
        storedImage.bytes !== image.bytes
      );
    });
    if (mismatched.length > 0) {
      throw new DatasetImportInvalidError(
        `Images have other metadata here: ${listed(mismatched.map((image) => image.digest))}`,
      );
    }
    let reviewing = manifest.images.filter(
      (
        image,
      ): image is typeof image & {
        annotation: NonNullable<typeof image.annotation>;
      } => image.annotation !== null,
    );
    if (reviewing.length > 0) {
      const existing = await db
        .select({
          digest: annotations.imageId,
          complete: annotations.complete,
          document: annotations.document,
        })
        .from(annotations)
        .where(
          and(
            eq(annotations.modelId, model.id),
            inArray(
              annotations.imageId,
              reviewing.map((i) => i.digest),
            ),
          ),
        );
      const byDigest = new Map(existing.map((r) => [r.digest, r]));
      const conflicting = reviewing.filter((i) => {
        const row = byDigest.get(i.digest);
        return (
          row &&
          (!row.complete ||
            canonicalJson(row.document) !== canonicalJson(i.annotation))
        );
      });
      reviewing = reviewing.filter((i) => !byDigest.has(i.digest));
      if (conflicting.length > 0) {
        throw new DatasetImportInvalidError(
          `Images are already reviewed for ${model.id}: ${listed(conflicting.map((image) => image.digest))}`,
        );
      }
    }
    await insertLockedSamples(
      model.id,
      manifest.images,
      tag ? [tag.id] : [],
      addedAt,
      db,
    );
    await insertUnclearImages(
      manifest.images
        .filter((image) => image.unclear)
        .map((image) => image.digest),
      db,
    );
    await insertImportedAnnotations(
      model.id,
      reviewing.map((image) => image.annotation),
      addedAt,
      db,
    );
    return { modelId: model.id, tagId: tag?.id ?? null };
  });
}
