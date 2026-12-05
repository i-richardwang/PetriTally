import { expect, test } from "bun:test";

import { instancesFromDetection } from "../../domain/annotation/detection";
import { YOLO26N_WHOLE_RECIPE } from "../../domain/training/recipes";
import type { TrainingWorkerOverview } from "../../domain/workers/read-model";
import { storeAnnotation } from "../annotations/documents";
import { signInAs } from "../testing/auth";
import { observeSamples } from "../testing/corpus";
import { imageDigest, resultFor } from "../testing/images";
import { seedDetectionResult } from "../testing/inference";
import { traditionalVersion } from "../testing/models";
import { readAnnotation } from "../testing/records";
import {
  recordTestHeartbeat,
  testHeartbeat,
  ULTRALYTICS_RUNTIME,
} from "../testing/workers";
import {
  claimTrainingRun,
  createTrainingRun,
  failTrainingRun,
} from "../training/runs";
import { modelDetail } from "./model-detail";

const account = (await signInAs("member")).user.id;

// Future test clock so workers heartbeating at real wall-clock time appear offline.
const HEARTBEAT_AT = new Date(Date.now() + 24 * 60 * 60 * 1000);
const OVERVIEW_AT = new Date(HEARTBEAT_AT.getTime() + 10_000);

test("the overview derives review progress and training readiness", async () => {
  const at = OVERVIEW_AT;
  const { version, tag } = await observeSamples(
    "overview",
    ["ov-a", "ov-b", "ov-c"],
    await traditionalVersion("overview-detector", "first"),
  );
  const worker = await recordTestHeartbeat(
    testHeartbeat("overview-worker"),
    HEARTBEAT_AT,
  );
  for (const name of ["ov-a", "ov-b"]) {
    const digest = await imageDigest(name);
    const result = await resultFor(version, name);
    await seedDetectionResult(
      { versionId: version.id, digest },
      result,
      worker,
    );
    await storeAnnotation(
      { digest, modelId: version.modelId },
      instancesFromDetection(result),
      null,
      "reviewer",
      true,
    );
  }

  let overview = await modelDetail(version.modelId, account, at);
  if (!overview) throw new Error("missing overview");
  const versionsTab = await modelDetail(
    version.modelId,
    account,
    at,
    "versions",
  );
  expect(versionsTab).toMatchObject({
    samples: [],
    samplesTotal: 3,
    confirmed: 2,
    validation: overview.validation,
  });
  expect(
    (await modelDetail(version.modelId, account, at, "samples"))?.samples,
  ).toEqual(overview.samples);
  expect(overview.model.id).toBe(version.modelId);
  expect(overview.confirmed).toBe(2);
  expect(overview.samples.map((image) => image.detectionCount)).toEqual([
    0,
    0,
    null,
  ]);
  expect(overview.training).toMatchObject({
    active: null,
    reviewedSinceLastRun: 2,
  });
  const online = (workers: TrainingWorkerOverview[]) =>
    workers.filter((worker) => worker.online);
  expect(online(overview.training.workers)).toEqual([]);

  const run = await createTrainingRun(
    version.modelId,
    { recipe: YOLO26N_WHOLE_RECIPE, targetWorkerId: null, tagIds: [tag.id] },
    account,
  );
  overview = await modelDetail(version.modelId, account, at);
  expect(overview?.training.active?.id).toBe(run.id);
  expect(overview?.training.reviewedSinceLastRun).toBe(0);
  const owner = await recordTestHeartbeat(
    {
      ...testHeartbeat("overview-trainer"),
      runtimes: [ULTRALYTICS_RUNTIME],
    },
    HEARTBEAT_AT,
  );
  expect((await claimTrainingRun(owner))?.id).toBe(run.id);
  await failTrainingRun(run.id, "stopped", { ...owner, attempt: 1 });
  overview = await modelDetail(version.modelId, account, at);
  expect(overview?.training.active).toBeNull();
  expect(online(overview?.training.workers ?? [])).toEqual([
    { workerId: "overview-trainer", online: true, personal: false },
  ]);

  const a = { digest: await imageDigest("ov-a"), modelId: version.modelId };
  const annotation = await readAnnotation(a);
  if (!annotation) throw new Error("missing annotation");
  await storeAnnotation(a, annotation.instances, annotation.instances);
  expect(
    (await modelDetail(version.modelId, account, at))?.training
      .reviewedSinceLastRun,
  ).toBe(0);
  await storeAnnotation(
    a,
    [
      {
        id: "added",
        class: "ungerminated",
        bbox: { x: 0, y: 0, width: 1, height: 1 },
      },
    ],
    annotation.instances,
  );
  expect(
    (await modelDetail(version.modelId, account, at))?.training
      .reviewedSinceLastRun,
  ).toBe(0);
  await storeAnnotation(
    { digest: await imageDigest("ov-c"), modelId: version.modelId },
    [],
    null,
    "reviewer",
    true,
  );
  expect(
    (await modelDetail(version.modelId, account, at))?.training
      .reviewedSinceLastRun,
  ).toBe(1);

  expect(
    (await modelDetail(version.modelId, account, at))?.runs.map(
      ({ run }) => run.id,
    ),
  ).toEqual([run.id]);

  const model = await modelDetail(version.modelId, account);
  expect(model?.versions.map((item) => item.version.id)).toContain(version.id);
  expect(model?.tags.map((item) => item.name)).toContain("overview");
  expect(
    model?.runs.find((summary) => summary.run.id === run.id)?.scopeLabel,
  ).toEqual("overview");
});

test("the overview is absent for an unknown model", async () => {
  expect(await modelDetail("nowhere", account)).toBeNull();
});
