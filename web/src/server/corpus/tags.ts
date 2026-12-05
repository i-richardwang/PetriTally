import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray } from "drizzle-orm";

import {
  CorpusNotFoundError,
  TagConflictError,
} from "../../domain/corpus/errors";
import { ModelNotFoundError } from "../../domain/models/errors";
import {
  database,
  type Executor,
  inTransaction,
  operationTime,
  single,
} from "../infra/db/client";
import { refusingUnique } from "../infra/db/errors";
import {
  modelSampleTagItems as items,
  modelSamples,
  models,
  modelSampleTags as tags,
} from "../infra/db/schema";

export async function lockCorpus(model: string, db: Executor) {
  const [row] = await db
    .select({ id: models.id, classes: models.classes, area: models.area })
    .from(models)
    .where(eq(models.id, model))
    // Serialize corpus writers and model deletion while allowing annotation FK key-share locks.
    .for("no key update");
  if (!row) throw new ModelNotFoundError(`Unknown model: ${model}`);
  return row;
}
export async function listModelTags(model: string, db?: Executor) {
  return (db ?? (await database()))
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(eq(tags.modelId, model))
    .orderBy(asc(tags.name));
}
export async function resolveTags(model: string, ids: string[], db: Executor) {
  if (!ids.length) return [];
  const selected = await db
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(and(eq(tags.modelId, model), inArray(tags.id, ids)))
    .orderBy(tags.name);
  if (selected.length !== new Set(ids).size)
    throw new CorpusNotFoundError("Unknown tag for this model");
  return selected;
}
function uniqueName<T>(model: string, name: string, write: () => Promise<T>) {
  if (name.trim().toLowerCase() === model.toLowerCase())
    throw new TagConflictError("Tag name cannot match the model ID");
  return refusingUnique(
    "model_sample_tags_name",
    () => new TagConflictError(`Tag already exists: ${name}`),
    write,
  );
}
export function createModelTag(
  { model, name }: { model: string; name: string },
  db?: Executor,
) {
  return inTransaction(db, async (db) => {
    await lockCorpus(model, db);
    return insertModelTag(model, name, await operationTime(db), db);
  });
}
export async function insertModelTag(
  model: string,
  name: string,
  createdAt: Date,
  db: Executor,
) {
  return single(
    await uniqueName(model, name, () =>
      db
        .insert(tags)
        .values({ modelId: model, id: randomUUID(), name, createdAt })
        .returning({ id: tags.id, name: tags.name }),
    ),
    "model_sample_tags",
  );
}
function tagCondition(model: string, tag: string) {
  return and(eq(tags.modelId, model), eq(tags.id, tag));
}
export function renameModelTag(
  { model, tag, name }: { model: string; tag: string; name: string },
  db?: Executor,
) {
  return inTransaction(db, async (db) => {
    await lockCorpus(model, db);
    const [row] = await uniqueName(model, name, () =>
      db
        .update(tags)
        .set({ name })
        .where(tagCondition(model, tag))
        .returning({ id: tags.id, name: tags.name }),
    );
    if (!row) throw new CorpusNotFoundError("Unknown tag");
    return row;
  });
}
export function deleteModelTag(
  { model, tag }: { model: string; tag: string },
  db?: Executor,
) {
  return inTransaction(db, async (db) => {
    await lockCorpus(model, db);
    await db.delete(tags).where(tagCondition(model, tag));
    return null;
  });
}
export function tagModelSamples(
  { model, tag, digests }: { model: string; tag: string; digests: string[] },
  attach: boolean,
  db?: Executor,
) {
  return inTransaction(db, async (db) => {
    await lockCorpus(model, db);
    await resolveTags(model, [tag], db);
    if (
      attach &&
      (await db.$count(
        modelSamples,
        and(
          eq(modelSamples.modelId, model),
          inArray(modelSamples.imageId, digests),
        ),
      )) !== new Set(digests).size
    )
      throw new CorpusNotFoundError("Unknown model sample");
    if (attach)
      await db
        .insert(items)
        .values(
          [...new Set(digests)].map((imageId) => ({
            modelId: model,
            tagId: tag,
            imageId,
          })),
        )
        .onConflictDoNothing();
    else
      await db
        .delete(items)
        .where(
          and(
            eq(items.tagId, tag),
            eq(items.modelId, model),
            inArray(items.imageId, digests),
          ),
        );
    return null;
  });
}
