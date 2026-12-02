import { and, eq } from "drizzle-orm";

import {
  TrainingArtifactInvalidError,
  TrainingRunConflictError,
} from "../../domain/training/errors";
import type {
  RecordImport,
  TrainingHistoryBatch,
  TrainingInputs,
} from "../../domain/training/history";
import { trainingRunId } from "../../domain/training/schema";
import { canonicalJson } from "../../lib/json/canonical";
import { type Executor, operationTime, transaction } from "../infra/db/client";
import {
  datasetSnapshots,
  modelVersions,
  trainingRecords,
} from "../infra/db/schema";
import { documentDigest } from "../infra/digest";
import { registerUploadedModel, requireModel } from "../models/public";
import { saveTrainingEpochs } from "./epochs";

type VersionTarget = Extract<RecordImport["target"], { kind: "version" }>;

/** The delivered version and its optional observations commit together. */
export function importModelUpload(
  uploadId: string,
  history?: TrainingHistoryBatch,
) {
  return transaction(async (db) => {
    const version = await registerUploadedModel(
      uploadId,
      null,
      await operationTime(db),
      db,
    );
    if (history) {
      await importTrainingRecord(
        {
          model: version.modelId,
          target: {
            kind: "version",
            versionId: version.id,
            runId: history.runId,
          },
          epochs: history.epochs,
        },
        db,
      );
    }
    return version;
  });
}

async function versionRecord(
  modelId: string,
  target: VersionTarget,
  db: Executor,
) {
  const [version] = await db
    .select()
    .from(modelVersions)
    .where(eq(modelVersions.id, target.versionId))
    .for("update");
  if (
    !version ||
    version.modelId !== modelId ||
    version.source.kind !== "import" ||
    version.artifact.kind !== "ultralytics"
  )
    throw new TrainingArtifactInvalidError(
      "Choose an imported version of this model",
    );
  if (
    target.runId &&
    version.trainingRecordId &&
    target.runId !== version.trainingRecordId
  )
    throw new TrainingRunConflictError(
      "Version already belongs to another run",
    );
  const knownEpoch = version.selectedEpoch;
  if (
    knownEpoch !== null &&
    target.selectedEpoch !== undefined &&
    knownEpoch !== target.selectedEpoch
  )
    throw new TrainingRunConflictError(
      "Version already has a different selected epoch",
    );
  return {
    runId:
      target.runId ??
      version.trainingRecordId ??
      trainingRunId(documentDigest({ version: version.id })),
    inputs: {
      recipe: version.artifact.training,
      dataset: version.source.provenance.dataset,
    },
    output: {
      versionId: version.id,
      selectedEpoch: target.selectedEpoch ?? knownEpoch,
    },
  };
}

/** Serialize imports for this run, including two callers declaring it for the first time. */
async function lockOfflineRecord(
  modelId: string,
  runId: string,
  inputs: TrainingInputs | undefined,
  at: Date,
  db: Executor,
) {
  if (inputs) {
    const { recipe, dataset } = inputs;
    // Keep the external declaration verbatim. Only a snapshot of this model
    // can link the record to a dataset in this workbench.
    const [snapshot] = dataset.snapshotId
      ? await db
          .select({ id: datasetSnapshots.id })
          .from(datasetSnapshots)
          .where(
            and(
              eq(datasetSnapshots.id, dataset.snapshotId),
              eq(datasetSnapshots.modelId, modelId),
            ),
          )
      : [];
    await db
      .insert(trainingRecords)
      .values({
        id: runId,
        modelId,
        createdAt: at,
        externalDataset: dataset,
        datasetSnapshotId: snapshot?.id,
        recipe,
      })
      .onConflictDoNothing();
  }
  const [record] = await db
    .select()
    .from(trainingRecords)
    .where(eq(trainingRecords.id, runId))
    .for("update");
  if (!record)
    throw new TrainingArtifactInvalidError(
      "A new record requires a recipe and dataset",
    );
  if (
    record.modelId !== modelId ||
    !record.externalDataset ||
    (inputs &&
      (canonicalJson(record.externalDataset) !==
        canonicalJson(inputs.dataset) ||
        canonicalJson(record.recipe) !== canonicalJson(inputs.recipe)))
  )
    throw new TrainingRunConflictError(
      "Run already exists with different training inputs",
    );
  return record;
}

export async function importTrainingRecord(
  { model, target, epochs }: RecordImport,
  db: Executor,
) {
  await requireModel(model, db);
  const { runId, inputs, output } =
    target.kind === "version"
      ? await versionRecord(model, target, db)
      : { ...target, output: null };
  const at = await operationTime(db);
  const record = await lockOfflineRecord(model, runId, inputs, at, db);
  if (
    Math.max(output?.selectedEpoch ?? 0, ...epochs.map(({ epoch }) => epoch)) >
    record.recipe.parameters.epochs
  )
    throw new TrainingArtifactInvalidError(
      "Epoch exceeds the planned training length",
    );
  await saveTrainingEpochs(runId, null, epochs, at, db);
  if (output)
    await db
      .update(modelVersions)
      .set({ trainingRecordId: runId, selectedEpoch: output.selectedEpoch })
      .where(eq(modelVersions.id, output.versionId));
  return { runId };
}
