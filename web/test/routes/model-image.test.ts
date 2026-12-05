import { expect, test } from "bun:test";
import type { z } from "zod";

import { imageReturnTarget } from "../../src/features/annotation/return-to-review";
import { Route as ModelImageRoute } from "../../src/routes/_workbench/models.$model_.images.$digest";
import { addModelSamples, listModelTags } from "../../src/server/corpus/public";
import { annotationImage } from "../../src/server/queries/public";
import { resultFor, storeTexts } from "../../src/server/testing/images";
import { seedDetectionResult } from "../../src/server/testing/inference";
import { traditionalVersion } from "../../src/server/testing/models";
import { TEST_RUNTIME } from "../../src/server/testing/workers";
import { expectNotFound, type RouteLoader } from "./loader";

test("an existing detection link and a pending review queue link still parse", () => {
  const search = ModelImageRoute.options.validateSearch as z.ZodType<{
    show?: "review" | "detection";
    queue?: "pending";
    version?: string;
  }>;
  expect(search.parse({ show: "detection" })).toEqual({ show: "detection" });
  expect(search.parse({ queue: "pending" })).toEqual({ queue: "pending" });
  expect(search.parse({ show: "original" })).toEqual({ show: undefined });
  expect(search.parse({ version: "candidate.v2", show: "detection" })).toEqual({
    version: "candidate.v2",
    show: "detection",
  });
  expect(search.parse({ version: "wrong/id" })).toEqual({ version: undefined });
  expect(search.parse({})).toEqual({});
});

test("the model image page rejects a malformed digest as not found", async () => {
  await expectNotFound(ModelImageRoute.options.loader as RouteLoader, {
    model: "seed-set",
    digest: "not-a-digest",
  });
});

test("a comparison image selects the requested model version and ignores unknown or foreign versions", async () => {
  const first = await traditionalVersion("image-version", "first");
  const next = await traditionalVersion(first.modelId, "next");
  const foreign = await traditionalVersion("foreign-preview", "first");
  const name = "image-version-preview",
    [digest] = await storeTexts([name]);
  const ref = { modelId: first.modelId, digest: digest! };
  for (const version of [first, next])
    await seedDetectionResult(
      { versionId: version.id, digest: ref.digest },
      await resultFor(version, name),
      { runtimes: [TEST_RUNTIME] },
    );
  expect(await annotationImage({ ...ref, version: next.id })).toMatchObject({
    selectedVersionId: next.id,
    hasCurrentVersion: true,
    review: { detection: { producer: { modelVersionId: next.id } } },
  });
  for (const version of [undefined, foreign.id, "unknown"])
    expect(await annotationImage({ ...ref, version })).toMatchObject({
      selectedVersionId: null,
      review: { detection: { producer: { modelVersionId: first.id } } },
    });
});

test("sample controls follow membership while batch return and queue steps follow the link", async () => {
  const version = await traditionalVersion("sample-review-navigation", "first");
  const model = version.modelId;
  const [digest] = await storeTexts(["queue-member"]);
  await addModelSamples({
    model,
    newTag: "Spring",
    images: [{ digest: digest!, filename: "spring.jpg" }],
  });
  const tags = await listModelTags(model);
  const view = await annotationImage({
    modelId: model,
    digest: digest!,
    queue: true,
  });
  expect(view).toMatchObject({
    corpus: {
      sample: {
        digest,
        split: "train",
        splitLocked: false,
        tags: [tags[0]!.id],
      },
      tags,
      steps: null,
    },
    queue: { position: { index: 1, total: 1 } },
  });
  const fromBatch = crypto.randomUUID();
  expect(
    imageReturnTarget(model, { fromBatch, queue: "pending" }),
  ).toMatchObject({
    to: "/models/$model/changesets/$batch",
    params: { model, batch: fromBatch },
  });
  expect(imageReturnTarget(model, { queue: "pending" }).to).toBe(
    "/models/$model/changesets",
  );
  expect(imageReturnTarget(model, { tag: tags[0]!.id })).toMatchObject({
    search: { tab: "samples", tag: tags[0]!.id },
  });
});
