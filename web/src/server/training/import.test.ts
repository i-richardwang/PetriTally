import { expect, test } from "bun:test";

import { transaction } from "../infra/db/client";
import {
  createModel,
  prepareModelUpload,
  uploadModelWeights,
} from "../models/public";
import {
  listModelTrainingRuns,
  modelDetail,
  readTrainingHistory,
  trainingRecordDetail,
} from "../queries/public";
import { signInAs } from "../testing/auth";
import { trainingBundle } from "../testing/model-bundle";
import { publication, recipe, trainingDataset } from "../testing/training";
import { controlTrainingRun } from "./control";
import { importModelUpload, importTrainingRecord } from "./import";
import { createTrainingRun } from "./runs";

test("offline observations can precede a version, merge missing cells and relink an existing delivery idempotently", async () => {
  const model = await createModel({
    id: "record-attachments",
    name: "Imported history",
    classes: ["seed"],
  });
  const weights = new TextEncoder().encode("one selected weight file");
  const bundle = trainingBundle(
    weights,
    publication,
    ["seed"],
    "external-snapshot",
  );
  bundle.provenance.selectedEpoch = 2;
  const runId = "offline-detection";
  const first = { epoch: 1, train: { box: 0.5 } };
  const input = {
    model: model.id,
    target: {
      kind: "record" as const,
      runId,
      inputs: { recipe, dataset: bundle.provenance.dataset },
    },
    epochs: [first],
  };
  await transaction((db) => importTrainingRecord(input, db));
  expect((await readTrainingHistory({ runId }))?.outputs).toEqual([]);
  const { uploadId } = await prepareModelUpload(model.id, bundle);
  await uploadModelWeights(uploadId, weights);
  const version = await importModelUpload(uploadId);
  const second = { epoch: 2, map50: 0.7 };
  const attach = {
    model: model.id,
    target: { kind: "version" as const, versionId: version.id, runId },
    epochs: [{ epoch: 1, train: { classification: 0.4 } }, second],
  };
  await transaction((db) => importTrainingRecord(attach, db));
  await transaction((db) =>
    importTrainingRecord(
      { model: model.id, target: { kind: "record", runId }, epochs: [second] },
      db,
    ),
  );
  await transaction((db) =>
    importTrainingRecord({ ...attach, epochs: [] }, db),
  );
  const history = await readTrainingHistory({ runId });
  if (history?.kind !== "offline")
    throw new Error("Expected the imported training record");
  expect(history.outputs).toEqual([{ id: version.id, selectedEpoch: 2 }]);
  expect(history.epochs[0]).toMatchObject({
    train: { box: 0.5, classification: 0.4 },
  });
  expect(history.epochs[0]).not.toHaveProperty("fitness");
  expect(history.epochs).toHaveLength(2);
  expect(await listModelTrainingRuns(model.id)).toEqual([history.run]);
  await Promise.all(
    [1, 2].map(() => transaction((db) => importTrainingRecord(attach, db))),
  );
  expect(await readTrainingHistory({ runId })).toEqual(history);
  await expect(
    transaction((db) =>
      importTrainingRecord(
        {
          ...attach,
          epochs: [
            { epoch: 3, map50: 0.9 },
            { epoch: 1, train: { box: 0 } },
          ],
        },
        db,
      ),
    ),
  ).rejects.toThrow(/Conflicting/);
  await expect(
    transaction((db) =>
      importTrainingRecord(
        { ...attach, target: { ...attach.target, runId: "another-record" } },
        db,
      ),
    ),
  ).rejects.toThrow(/another run/);
  await expect(
    transaction((db) =>
      importTrainingRecord({ ...attach, model: "seed-detector" }, db),
    ),
  ).rejects.toThrow(/this model/);
  expect(await readTrainingHistory({ runId })).toEqual(history);
  const supplement = {
    ...attach,
    epochs: [
      { epoch: 1, learningRate: 0 },
      { epoch: 2, train: { box: 0 } },
      { epoch: 3, precision: 0.8 },
    ],
  };
  await transaction((db) => importTrainingRecord(supplement, db));
  const supplemented = await readTrainingHistory({ runId });
  expect(supplemented?.epochs).toMatchObject([
    { ...history.epochs[0], learningRate: 0 },
    { ...history.epochs[1], train: { box: 0 } },
    { epoch: 3, precision: 0.8 },
  ]);
  const detail = await modelDetail(model.id, "viewer");
  expect(detail?.runs).toHaveLength(1);
  expect(detail?.runs[0]).toMatchObject({
    scopeLabel: null,
    completed: 3,
    best: null,
    versionId: version.id,
  });
  expect(detail?.versions[0]?.training).toEqual({
    runId,
    images: null,
  });
  expect(
    await trainingRecordDetail("another-model", runId, "reader"),
  ).toBeNull();
  expect((await trainingRecordDetail(model.id, runId, "reader"))?.kind).toBe(
    "offline",
  );
  expect((await importModelUpload(uploadId, { epochs: [second] })).id).toBe(
    version.id,
  );
});

test("a conflict during combined registration rolls back the version as well as the record", async () => {
  const model = await createModel({
    id: "atomic-record",
    name: "Atomic delivery",
    classes: ["seed"],
  });
  const weights = new TextEncoder().encode("atomic delivery");
  const bundle = trainingBundle(
    weights,
    publication,
    ["seed"],
    "external-data",
  );
  const { uploadId } = await prepareModelUpload(model.id, bundle);
  await uploadModelWeights(uploadId, weights);
  const row = { epoch: 1, precision: 0.5 };
  await expect(
    importModelUpload(uploadId, { epochs: [row, { ...row, precision: 0 }] }),
  ).rejects.toThrow(/Conflicting/);
  const detail = await modelDetail(model.id, "viewer");
  expect(detail?.runs).toEqual([]);
  expect(detail?.versions).toEqual([]);
  const version = await importModelUpload(uploadId, { epochs: [row] });
  const repeated = await importModelUpload(uploadId, { epochs: [row] });
  expect(repeated.id).toBe(version.id);
  expect((await modelDetail(model.id, "viewer"))?.runs).toHaveLength(1);
  const selectEpoch = (selectedEpoch: number) =>
    transaction((db) =>
      importTrainingRecord(
        {
          model: model.id,
          target: { kind: "version", versionId: version.id, selectedEpoch },
          epochs: [],
        },
        db,
      ),
    );
  await expect(selectEpoch(recipe.parameters.epochs + 1)).rejects.toThrow(
    /planned training length/,
  );
  const { runId } = await selectEpoch(2);
  await expect(selectEpoch(1)).rejects.toThrow(/different selected epoch/);
  expect((await readTrainingHistory({ runId }))?.outputs).toEqual([
    { id: version.id, selectedEpoch: 2 },
  ]);
});

test("offline records can reference a local snapshot without acquiring a managed job or overwriting its history", async () => {
  const { user } = await signInAs("member");
  const dataset = await trainingDataset("shared-snapshot-history");
  const managed = await createTrainingRun(
    dataset.id,
    { recipe, targetWorkerId: null },
    user.id,
  );
  try {
    const input = {
      model: dataset.modelId,
      target: {
        kind: "record" as const,
        runId: "offline-snapshot",
        inputs: {
          recipe,
          dataset: {
            description: "Snapshot export",
            fingerprint: null,
            snapshotId: managed.datasetSnapshotId,
          },
        },
      },
      epochs: [{ epoch: 1, recall: 0 }],
    };
    await transaction((db) => importTrainingRecord(input, db));
    expect(
      (await modelDetail(dataset.id, user.id))?.runs.map((row) => row.run.id),
    ).toContain(input.target.runId);
    expect(
      (await readTrainingHistory({ runId: input.target.runId }))?.scopeLabel,
    ).toBe("");
    await expect(
      transaction((db) =>
        importTrainingRecord(
          { ...input, target: { ...input.target, runId: managed.id } },
          db,
        ),
      ),
    ).rejects.toThrow(/different training inputs/);
    expect(
      (await trainingRecordDetail(dataset.modelId, input.target.runId, user.id))
        ?.scopeLabel,
    ).toBe("");
    expect((await readTrainingHistory({ runId: managed.id }))?.epochs).toEqual(
      [],
    );
    const weights = new TextEncoder().encode(
      "trained on the exported snapshot",
    );
    const bundle = trainingBundle(
      weights,
      publication,
      ["ungerminated"],
      managed.datasetSnapshotId,
    );
    bundle.provenance.dataset = input.target.inputs.dataset;
    const upload = await prepareModelUpload(dataset.modelId, bundle);
    await uploadModelWeights(upload.uploadId, weights);
    const version = await importModelUpload(upload.uploadId, {
      runId: input.target.runId,
      epochs: [],
    });
    const overview = await modelDetail(dataset.modelId, "viewer");
    expect(
      overview?.versions.find((item) => item.version.id === version.id)
        ?.training,
    ).toEqual({
      runId: input.target.runId,
      images: 2,
    });
  } finally {
    await controlTrainingRun(
      dataset.id,
      managed.id,
      0,
      { action: "cancel" },
      user.id,
    );
  }
});
