import { and, eq } from "drizzle-orm";

import {
  TrainingArtifactInvalidError,
  TrainingRunConflictError,
} from "../../domain/training/errors";
import type { TrainingInputs } from "../../domain/training/history";
import { canonicalJson } from "../../lib/json/canonical";
import type { Executor } from "../infra/db/client";
import {
  trainingRecords,
  trainingRecordTrainImages,
  trainingSnapshots,
} from "../infra/db/schema";

/** Serializes imports per run, including concurrent first-time declarations. */
export async function lockOfflineRecord(
  modelId: string,
  runId: string,
  inputs: TrainingInputs | undefined,
  at: Date,
  db: Executor,
) {
  if (inputs) {
    const { recipe, corpus } = inputs;
    // Only link to a local corpus if the snapshot belongs to this model; otherwise keep external declaration verbatim.
    const [snapshot] = corpus.snapshotId
      ? await db
          .select({ id: trainingSnapshots.id })
          .from(trainingSnapshots)
          .where(
            and(
              eq(trainingSnapshots.id, corpus.snapshotId),
              eq(trainingSnapshots.modelId, modelId),
            ),
          )
      : [];
    const created = await db
      .insert(trainingRecords)
      .values({
        id: runId,
        modelId,
        createdAt: at,
        kind: "offline",
        trainMembershipKnown: !!snapshot || corpus.trainDigests !== undefined,
        externalCorpus: corpus,
        snapshotId: snapshot?.id,
        recipe,
      })
      .onConflictDoNothing()
      .returning({ id: trainingRecords.id });
    if (created.length && corpus.trainDigests?.length) {
      await db.insert(trainingRecordTrainImages).values(
        [...new Set(corpus.trainDigests)].map((imageId) => ({
          recordId: runId,
          modelId,
          imageId,
        })),
      );
    }
  }
  const [record] = await db
    .select()
    .from(trainingRecords)
    .where(eq(trainingRecords.id, runId))
    .for("update");
  if (!record)
    throw new TrainingArtifactInvalidError(
      "A new record requires a recipe and corpus",
    );
  if (
    record.modelId !== modelId ||
    !record.externalCorpus ||
    (inputs &&
      (canonicalJson(record.externalCorpus) !== canonicalJson(inputs.corpus) ||
        canonicalJson(record.recipe) !== canonicalJson(inputs.recipe)))
  )
    throw new TrainingRunConflictError(
      "Run already exists with different training inputs",
    );
  return record;
}
