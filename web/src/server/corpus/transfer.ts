import { and, eq, inArray, sql } from "drizzle-orm";

import {
  DatasetImportInvalidError,
  TagConflictError,
} from "../../domain/corpus/errors";
import type { DatasetManifest } from "../../domain/corpus/manifest";
import { classesAmong } from "../../domain/models/classes";
import { canonicalJson } from "../../lib/json/canonical";
import { insertImportedAnnotations } from "../annotations/public";
import { insertUnclearImages, lockImage } from "../images/public";
import {
  type Executor,
  inSnapshot,
  operationTime,
  snapshot,
  transaction,
} from "../infra/db/client";
import {
  annotations,
  images,
  modelSampleTags,
  models,
} from "../infra/db/schema";
import { requireModel } from "../models/public";
import { listImageRecords } from "./records";
import { insertSamples } from "./samples";
import { createModelTag, lockCorpus, resolveTags } from "./tags";

export async function readDatasetManifest(
  name: string,
): Promise<DatasetManifest | null> {
  return snapshot(async (db) => {
    const [model] = await db
      .select({ id: models.id })
      .from(models)
      .where(eq(models.id, name));
    if (model) return corpusManifest(model.id, undefined, db);
    const matches = await db
      .select()
      .from(modelSampleTags)
      .where(sql`lower(${modelSampleTags.name})=lower(${name})`)
      .limit(2);
    if (matches.length > 1)
      throw new TagConflictError("Tag name occurs on multiple models");
    return matches[0]
      ? corpusManifest(matches[0].modelId, matches[0].id, db)
      : null;
  });
}
export async function corpusManifest(
  modelId: string,
  tagId?: string,
  db?: Executor,
): Promise<DatasetManifest> {
  return inSnapshot(db, async (db) => {
    const model = await requireModel(modelId, db);
    const ids = tagId ? [tagId] : [];
    const [tag] = await resolveTags(modelId, ids, db);
    const records = await listImageRecords(modelId, db, ids);
    return {
      schemaVersion: 1,
      dataset: tag?.name ?? model.id,
      model: { id: model.id, classes: model.classes, area: model.area },
      images: records.map(
        ({ image, detection, annotation, complete, dish, unclear }) => ({
          digest: image.digest,
          width: image.width,
          height: image.height,
          filename: image.filename,
          bytes: image.bytes,
          split: image.split,
          coverage: model.area === "dish" ? dish.coverage : null,
          detection,
          annotation: complete ? annotation : null,
          unclear,
        }),
      ),
    };
  });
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
    await lockCorpus(manifest.model.id, db);
    const addedAt = await operationTime(db);
    const model = await requireModel(manifest.model.id, db);
    if (!classesAmong(manifest.model.classes, model.classes)) {
      throw new DatasetImportInvalidError(
        `Model ${model.id} has classes ${listed(model.classes)}, not ${listed(manifest.model.classes)}`,
      );
    }
    const [existingTag] = await db
      .select()
      .from(modelSampleTags)
      .where(
        and(
          eq(modelSampleTags.modelId, model.id),
          sql`lower(${modelSampleTags.name})=lower(${manifest.dataset})`,
        ),
      );
    const isModelScope =
      manifest.dataset.toLowerCase() === model.id.toLowerCase();
    if (rejectExistingTag && !isModelScope && existingTag)
      throw new TagConflictError("A tag with this name already exists");
    const tag = isModelScope
      ? null
      : (existingTag ??
        (await createModelTag(
          { model: model.id, name: manifest.dataset },
          db,
        )));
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
    await insertSamples(model.id, manifest.images, tag ? [tag.id] : [], db);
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
