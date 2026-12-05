import { expect, test } from "bun:test";

import { storeAnnotation } from "../annotations/public";
import { archiveExperiment } from "../experiments/public";
import { setCurrentVersion } from "../models/public";
import { agentProposal } from "../testing/annotation";
import { snapshotImages } from "../testing/datasets";
import { observeImages } from "../testing/experiments";
import { countedResult } from "../testing/images";
import { seedDetectionResult } from "../testing/inference";
import { registerTrainedVersion, traditionalVersion } from "../testing/models";
import { TEST_RUNTIME, ULTRALYTICS_RUNTIME } from "../testing/workers";
import { experimentPage } from "./experiment-page";
import { listExperimentOverviews } from "./list-experiment-overviews";
import { listModelOverviews } from "./list-model-overviews";
import { modelDetail } from "./model-detail";
import { versionComparisonDetail } from "./version-comparison-detail";

test("a candidate is scored against the reviewers' counts on the held-out images both versions have read", async () => {
  const baseline = await traditionalVersion("compare-detector", "compare-v1");
  const candidate = await registerTrainedVersion(
    "compare-detector",
    "compare-v2",
  );
  const [exactForCandidate, exactForCurrent, unreadByCurrent, trained] =
    await snapshotImages(candidate, [
      {
        content: "compare-a",
        split: "val",
        reviewed: { ungerminated: 5, germinated: 3 },
      },
      { content: "compare-b", split: "val", reviewed: { ungerminated: 2 } },
      { content: "compare-c", split: "val", reviewed: { ungerminated: 1 } },
      { content: "compare-d", split: "train", reviewed: { ungerminated: 4 } },
    ]);
  const read = async (
    version: typeof baseline,
    content: string,
    digest: string,
    counted: Record<string, number>,
  ) => {
    const runtime =
      version.artifact.kind === "ultralytics"
        ? ULTRALYTICS_RUNTIME
        : TEST_RUNTIME;
    await seedDetectionResult(
      { versionId: version.id, digest },
      await countedResult(version, content, counted, runtime),
      { runtimes: [runtime] },
    );
  };
  await read(candidate, "compare-a", exactForCandidate!, {
    ungerminated: 5,
    germinated: 3,
  });
  await read(candidate, "compare-b", exactForCurrent!, { ungerminated: 3 });
  await read(candidate, "compare-c", unreadByCurrent!, { ungerminated: 1 });
  await read(baseline, "compare-a", exactForCandidate!, { ungerminated: 8 });
  await read(baseline, "compare-b", exactForCurrent!, { ungerminated: 2 });

  const comparison = await versionComparisonDetail(
    candidate.modelId,
    candidate.id,
  );
  expect(comparison).toMatchObject({
    currentVersionId: baseline.id,
    heldOut: 3,
    candidate: { read: 3, failed: 0 },
    current: { read: 2, failed: 0 },
    scored: 2,
    accuracy: {
      candidate: { meanError: { ungerminated: 0.5, germinated: 0 } },
      current: { meanError: { ungerminated: 1.5, germinated: 1.5 } },
    },
  });
  expect(comparison!.images.map((image) => image.digest)).not.toContain(
    trained,
  );
  expect(
    comparison!.images.find((image) => image.digest === unreadByCurrent)
      ?.current,
  ).toBeNull();

  const versions = (await modelDetail(candidate.modelId))!.versions;
  expect(
    versions.map(({ version, training, current, comparison }) => ({
      id: version.id,
      training,
      current,
      scored: comparison?.scored ?? null,
    })),
  ).toEqual([
    {
      id: candidate.id,
      training: {
        runId: "compare-detector.compare-v2.run",
        images: 4,
      },
      current: false,
      scored: 2,
    },
    { id: baseline.id, training: null, current: true, scored: null },
  ]);

  await setCurrentVersion({ model: candidate.modelId, version: candidate.id });
  expect(
    await versionComparisonDetail(candidate.modelId, candidate.id),
  ).toBeNull();
});

test("following and archived experiments resolve and report independent versions", async () => {
  const first = await traditionalVersion("impact-model", "first");
  const candidate = await registerTrainedVersion(first.modelId, "next");
  const following = await observeImages(
    "Follow impact",
    ["impact-waiting", "impact-confirmed"],
    first,
  );
  const pinned = await observeImages(
    "Archived impact",
    ["impact-archived"],
    first,
  );
  await storeAnnotation(
    { digest: following.digests[1]!, modelId: first.modelId },
    [],
    null,
    "reviewer",
    true,
  );
  await agentProposal({
    digest: following.digests[0]!,
    modelId: first.modelId,
  });
  await archiveExperiment({ experiment: pinned.experiment.id });
  expect(
    (await versionComparisonDetail(first.modelId, candidate.id))?.impact,
  ).toEqual({
    followingExperiments: [
      {
        id: following.experiment.id,
        name: following.experiment.name,
        unconfirmedPhotos: 1,
      },
    ],
    pinnedExperimentsCount: 1,
  });
  await setCurrentVersion({ model: first.modelId, version: candidate.id });
  const catalog = (await listExperimentOverviews()).filter(
    (e) => e.model.id === first.modelId,
  );
  expect(
    catalog.find((e) => e.experiment.id === following.experiment.id),
  ).toMatchObject({ effectiveVersionId: candidate.id, pendingAiImages: 1 });
  expect(
    catalog.find((e) => e.experiment.id === pinned.experiment.id),
  ).toMatchObject({ effectiveVersionId: first.id, pendingAiImages: 0 });
  expect(
    (await listModelOverviews()).find((e) => e.model.id === first.modelId),
  ).toMatchObject({
    activeExperimentsCount: 1,
    pendingAiImages: 1,
    currentVersionId: candidate.id,
    records: { experiments: 2 },
  });
  expect(await modelDetail(first.modelId)).toMatchObject({
    activeExperimentsCount: 1,
    pendingAiImages: 1,
    experiments: expect.arrayContaining([
      {
        id: pinned.experiment.id,
        name: pinned.experiment.name,
        pinnedVersionId: first.id,
        archivedAt: expect.any(String),
        units: 1,
        observations: 1,
      },
    ]),
  });
  const page = await experimentPage(following.experiment.id, {
    tab: "treatments",
  });
  expect(page).toMatchObject({
    frame: {
      pendingAiImages: 1,
      firstPendingObservation: following.observation.id,
      firstPendingUnit: expect.any(String),
    },
  });
});
