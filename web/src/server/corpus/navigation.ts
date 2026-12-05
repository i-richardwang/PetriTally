import { and, eq, sql } from "drizzle-orm";

import { resolveDishCoverage } from "../images/public";
import type { Executor } from "../infra/db/client";
import {
  annotations,
  images,
  modelSamples,
  modelSampleTagItems,
} from "../infra/db/schema";
import { sampleOrder, trainedWith, withTags } from "./samples";
import { listModelTags } from "./tags";

export async function corpusNavigation(
  model: string,
  digest: string,
  tag: string | undefined,
  db: Executor,
  includeSteps = true,
) {
  const [sample] = await db
    .select({
      digest: modelSamples.imageId,
      filename: modelSamples.filename,
      split: modelSamples.split,
      width: images.width,
      height: images.height,
      dishAnalysis: images.dishAnalysis,
      splitLocked: trainedWith(model, digest),
    })
    .from(modelSamples)
    .innerJoin(images, eq(images.id, modelSamples.imageId))
    .where(
      and(eq(modelSamples.modelId, model), eq(modelSamples.imageId, digest)),
    );
  if (!sample) return null;
  const members = includeSteps
    ? await db
        .select({
          digest: modelSamples.imageId,
          confirmed: sql<boolean>`coalesce(${annotations.complete},false)`,
        })
        .from(modelSamples)
        .leftJoin(
          annotations,
          and(
            eq(annotations.modelId, modelSamples.modelId),
            eq(annotations.imageId, modelSamples.imageId),
          ),
        )
        .where(and(eq(modelSamples.modelId, model), withTags(tag ? [tag] : [])))
        .orderBy(...sampleOrder())
    : [];
  const index = members.findIndex((row) => row.digest === digest);
  const assigned = await db
    .select({ id: modelSampleTagItems.tagId })
    .from(modelSampleTagItems)
    .where(
      and(
        eq(modelSampleTagItems.modelId, model),
        eq(modelSampleTagItems.imageId, digest),
      ),
    );
  return {
    sample: {
      digest: sample.digest,
      filename: sample.filename,
      split: sample.split,
      splitLocked: sample.splitLocked,
      dish: resolveDishCoverage(sample).coverage !== null,
      tags: assigned.map((t) => t.id),
    },
    tags: await listModelTags(model, db),
    steps:
      index < 0
        ? null
        : {
            previous: members[index - 1]?.digest,
            next: members[index + 1]?.digest,
            nextPending: [
              ...members.slice(index + 1),
              ...members.slice(0, index),
            ].find((r) => !r.confirmed)?.digest,
            position: { index: index + 1, total: members.length },
          },
  };
}
