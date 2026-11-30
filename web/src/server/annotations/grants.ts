import { and, eq, getTableColumns } from "drizzle-orm";
import type { z } from "zod";

import type { grantSchema } from "../../domain/annotation/changesets";
import { database, type Executor, transaction } from "../infra/db/client";
import {
  datasets,
  annotationGrants as grants,
  models,
} from "../infra/db/schema";
import { documentDigest } from "../infra/digest";
import { refuse } from "./changesets";
export async function createGrant(
  input: z.infer<typeof grantSchema>,
  actor: string,
) {
  return transaction(async (db) => {
    const [model] = await db
      .select()
      .from(models)
      .where(eq(models.id, input.modelId))
      .for("share");
    if (!model) return refuse("Unknown model");
    if (
      input.instructionsHash !== documentDigest(model.annotation.instructions)
    )
      refuse("Model instructions changed");
    if (
      input.datasetId &&
      !(
        await db
          .select({ id: datasets.id })
          .from(datasets)
          .where(
            and(
              eq(datasets.id, input.datasetId),
              eq(datasets.modelId, input.modelId),
            ),
          )
      ).length
    )
      refuse("Dataset belongs to another model");
    await db.insert(grants).values({
      id: crypto.randomUUID(),
      actor,
      modelId: model.id,
      datasetId: input.datasetId,
      split: input.split,
      allowed: input.allowed,
      maxOps: input.cap,
      remaining: input.cap,
      instructionsHash: input.instructionsHash,
    });
  });
}
export async function revokeGrant(id: string) {
  await (
    await database()
  )
    .update(grants)
    .set({ active: false })
    .where(eq(grants.id, id));
}
export async function modelGrants(modelId: string, executor?: Executor) {
  return (executor ?? (await database()))
    .select({ ...getTableColumns(grants), datasetName: datasets.name })
    .from(grants)
    .leftJoin(datasets, eq(datasets.id, grants.datasetId))
    .where(and(eq(grants.modelId, modelId), eq(grants.active, true)));
}
