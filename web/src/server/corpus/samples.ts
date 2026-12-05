import { and, asc, eq, inArray, or, type SQLWrapper, sql } from "drizzle-orm";

import {
  CorpusNotFoundError,
  SampleModelMismatchError,
  SplitLockedError,
} from "../../domain/corpus/errors";
import type {
  AddSamples,
  ObservationPhotographs,
} from "../../domain/corpus/schema";
import { ExperimentObservationImageNotFoundError } from "../../domain/experiments/errors";
import type {
  ObservationImageRef,
  ObservationRef,
} from "../../domain/experiments/schema";
import type { ImageSplit } from "../../domain/training/schema";
import { lockImage } from "../images/public";
import {
  type Executor,
  inTransaction,
  operationTime,
} from "../infra/db/client";
import {
  datasetSnapshotImages,
  experimentObservationImages,
  experiments,
  images,
  modelSamples,
  modelSampleTagItems,
} from "../infra/db/schema";
import { insertModelTag, lockCorpus, resolveTags } from "./tags";

export function sampleOrder() {
  return [
    asc(modelSamples.addedAt),
    asc(modelSamples.filename),
    asc(modelSamples.imageId),
  ];
}
export function trainedWith(
  model: SQLWrapper | string,
  image: SQLWrapper | string,
) {
  return sql<boolean>`exists(select 1 from ${datasetSnapshotImages} where ${datasetSnapshotImages.modelId}=${model} and ${datasetSnapshotImages.imageId}=${image} and ${datasetSnapshotImages.split}='train')`;
}
export function withTags(tagIds: string[] | undefined) {
  return tagIds?.length
    ? sql`exists(select 1 from ${modelSampleTagItems} where ${modelSampleTagItems.modelId}=${modelSamples.modelId} and ${modelSampleTagItems.imageId}=${modelSamples.imageId} and ${inArray(modelSampleTagItems.tagId, tagIds)})`
    : undefined;
}
function describeObservationImage({
  experiment,
  observationImage,
}: ObservationImageRef): string {
  return `${experiment}/${observationImage}`;
}

function atObservationImage({
  experiment,
  observationImage,
}: ObservationImageRef) {
  return and(
    eq(experimentObservationImages.experimentId, experiment),
    eq(experimentObservationImages.id, observationImage),
  );
}

interface ObservedImage {
  digest: string;
  filename: string;
  modelId: string;
}

function observedImages(db: Executor) {
  return db
    .select({
      experimentId: experimentObservationImages.experimentId,
      observationImageId: experimentObservationImages.id,
      digest: experimentObservationImages.imageId,
      filename: experimentObservationImages.filename,
      modelId: experiments.modelId,
    })
    .from(experimentObservationImages)
    .innerJoin(
      experiments,
      eq(experiments.id, experimentObservationImages.experimentId),
    )
    .$dynamic();
}

async function resolveObservationImages(
  { experiment, observation }: ObservationRef,
  db: Executor,
): Promise<ObservedImage[]> {
  const observed = await observedImages(db).where(
    and(
      eq(experimentObservationImages.experimentId, experiment),
      eq(experimentObservationImages.observationId, observation),
    ),
  );
  if (!observed.length) {
    throw new ExperimentObservationImageNotFoundError(
      `The observation holds no photographs: ${experiment}/${observation}`,
    );
  }
  return observed;
}

async function resolveObservedImages(
  images: ObservationPhotographs,
  db: Executor,
): Promise<ObservedImage[]> {
  if (!Array.isArray(images)) return resolveObservationImages(images, db);
  const rows = await observedImages(db).where(
    or(...images.map(atObservationImage)),
  );
  const byRef = new Map(
    rows.map((row) => [
      describeObservationImage({
        experiment: row.experimentId,
        observationImage: row.observationImageId,
      }),
      row,
    ]),
  );
  const missing = images.filter(
    (image) => !byRef.has(describeObservationImage(image)),
  );
  if (missing.length > 0) {
    throw new ExperimentObservationImageNotFoundError(
      `Not experiment observation images: ${missing.map(describeObservationImage).join(", ")}`,
    );
  }
  return images.map((image) => byRef.get(describeObservationImage(image))!);
}

type Photo = { digest: string; filename: string; split?: ImageSplit | null };
// Callers hold the model lock and have validated the tags and locked image digests.
export async function insertLockedSamples(
  model: string,
  photos: Photo[],
  tagIds: string[],
  addedAt: Date,
  db: Executor,
) {
  if (!photos.length) return { added: 0, existing: 0 };
  const digests = photos.map((photo) => photo.digest);
  const trained = await db
    .selectDistinct({ digest: datasetSnapshotImages.imageId })
    .from(datasetSnapshotImages)
    .where(
      and(
        eq(datasetSnapshotImages.modelId, model),
        eq(datasetSnapshotImages.split, "train"),
        inArray(datasetSnapshotImages.imageId, digests),
      ),
    );
  const locked = new Set(trained.map((row) => row.digest));
  const created = await db
    .insert(modelSamples)
    .values(
      photos.map(({ digest, filename, split }) => ({
        modelId: model,
        imageId: digest,
        filename,
        addedAt,
        split: locked.has(digest) ? "train" : (split ?? null),
      })),
    )
    .onConflictDoNothing()
    .returning({ id: modelSamples.imageId });
  for (const tagId of new Set(tagIds))
    await db
      .insert(modelSampleTagItems)
      .values(digests.map((imageId) => ({ modelId: model, imageId, tagId })))
      .onConflictDoNothing();
  return { added: created.length, existing: digests.length - created.length };
}
export function addModelSamples(
  { model, images: source, tags = [], newTag }: AddSamples,
  db?: Executor,
) {
  return inTransaction(db, async (db) => {
    await lockCorpus(model, db);
    let photos: Photo[];
    if (Array.isArray(source) && source.every((p): p is Photo => "digest" in p))
      photos = source;
    else {
      const observed =
        !Array.isArray(source) && !("observation" in source)
          ? await observedImages(db).where(
              eq(experimentObservationImages.experimentId, source.experiment),
            )
          : await resolveObservedImages(source as ObservationPhotographs, db);
      if (!observed.length)
        throw new ExperimentObservationImageNotFoundError(
          "The experiment holds no photographs",
        );
      if (observed.some((p) => p.modelId !== model))
        throw new SampleModelMismatchError(
          "Experiment belongs to another model",
        );
      photos = observed;
    }
    await resolveTags(model, tags, db);
    const unique = [...new Map(photos.map((p) => [p.digest, p])).values()].sort(
      (a, b) => a.digest.localeCompare(b.digest),
    );
    if (!unique.length) return { added: 0, existing: 0 };
    const digests = unique.map((p) => p.digest);
    for (const digest of digests) await lockImage(digest, db);
    const stored = await db
      .select({ id: images.id })
      .from(images)
      .where(inArray(images.id, digests));
    if (stored.length !== digests.length)
      throw new CorpusNotFoundError("Unknown image");
    const at = await operationTime(db);
    const ids = newTag
      ? [...tags, (await insertModelTag(model, newTag, at, db)).id]
      : tags;
    return insertLockedSamples(model, unique, ids, at, db);
  });
}
export function removeModelSamples(
  { model, digests }: { model: string; digests: string[] },
  db?: Executor,
) {
  return inTransaction(db, async (db) => {
    await lockCorpus(model, db);
    const removed = await db
      .delete(modelSamples)
      .where(
        and(
          eq(modelSamples.modelId, model),
          inArray(modelSamples.imageId, digests),
        ),
      )
      .returning({ id: modelSamples.imageId });
    return {
      removed: removed.length,
      absent: new Set(digests).size - removed.length,
    };
  });
}
export function setSampleSplit(
  {
    model,
    digest,
    split,
  }: { model: string; digest: string; split: ImageSplit },
  db?: Executor,
) {
  return inTransaction(db, async (db) => {
    await lockCorpus(model, db);
    const condition = and(
      eq(modelSamples.modelId, model),
      eq(modelSamples.imageId, digest),
    );
    const [sample] = await db
      .select({ locked: trainedWith(model, digest) })
      .from(modelSamples)
      .where(condition);
    if (!sample) throw new CorpusNotFoundError("Unknown sample");
    if (split === "val" && sample.locked)
      throw new SplitLockedError(
        "A previous training snapshot used this image for training",
      );
    await db.update(modelSamples).set({ split }).where(condition);
    return null;
  });
}
