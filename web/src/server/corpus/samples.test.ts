import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { instancesFromDetection } from "../../domain/annotation/detection";
import {
  insertImportedAnnotations,
  storeAnnotation,
} from "../annotations/documents";
import { storeImage } from "../images/store";
import { database, transaction } from "../infra/db/client";
import { createModel, deleteModel } from "../models/public";
import { contendedTest } from "../testing/contention";
import { observeSamples, reviewedCorpus } from "../testing/corpus";
import { FIXTURE_EDGE, resultFor, storeTexts } from "../testing/images";
import { seedDetectionResult } from "../testing/inference";
import { traditionalVersion } from "../testing/models";
import {
  readAnnotation,
  readImageRecord,
  storedDetection,
} from "../testing/records";
import { testHeartbeat } from "../testing/workers";
import { createDatasetSnapshot } from "../training/snapshots";
import { listImageRecords } from "./records";
import { addModelSamples, removeModelSamples, setSampleSplit } from "./samples";
import {
  createModelTag,
  deleteModelTag,
  lockCorpus,
  renameModelTag,
} from "./tags";

const worker = testHeartbeat("corpus-worker");
test("a source that is not an image is not stored", async () => {
  await expect(storeImage(new TextEncoder().encode("notes"))).rejects.toThrow(
    /JPEG, PNG, or TIFF/,
  );
  await expect(storeImage(new Uint8Array())).rejects.toThrow(/empty/);
});

test("removes the membership; the review and the detection stay with the image", async () => {
  const { version, digests } = await observeSamples("rm", ["rm-bytes"]);
  const digest = digests[0]!;
  const ref = { model: version.modelId, digest };
  const target = { versionId: version.id, digest };
  const result = await resultFor(version, "rm-bytes");
  await seedDetectionResult(target, result, worker);
  await storeAnnotation(
    { digest, modelId: version.modelId },
    instancesFromDetection(result),
    null,
  );

  expect(
    await removeModelSamples({ model: version.modelId, digests: [digest] }),
  ).toMatchObject({ removed: 1, absent: 0 });
  expect(await readImageRecord(ref)).toBeNull();
  expect(
    await readAnnotation({ digest, modelId: version.modelId }),
  ).not.toBeNull();
  expect(await storedDetection(target)).toEqual(result);
  expect(
    await removeModelSamples({ model: version.modelId, digests: [digest] }),
  ).toMatchObject({ removed: 0, absent: 1 });
});

test("a previously trained image stays locked across removal, reupload and tag deletion", async () => {
  const { version, tag } = await reviewedCorpus(
    "spring",
    ["history-one", "history-two", "history-three"],
    await traditionalVersion("lock-test", "one"),
  );
  const model = version.modelId;
  const snap = await transaction((db) =>
    createDatasetSnapshot(model, { tagIds: [tag.id] }, new Date(), db),
  );
  const digest = snap.images.find((i) => i.split === "train")!.digest;
  const change = () => setSampleSplit({ model, digest, split: "val" });
  await expect(change()).rejects.toMatchObject({ category: "conflict" });
  await deleteModelTag({ model, tag: tag.id });
  await removeModelSamples({ model, digests: [digest] });
  await addModelSamples({ model, images: [{ digest, filename: "again.jpg" }] });
  expect(
    (await listImageRecords(model)).find((i) => i.image.digest === digest)
      ?.image,
  ).toMatchObject({ split: "train", splitLocked: true, tags: [] });
  await expect(change()).rejects.toMatchObject({ category: "conflict" });
  expect(
    (await createDatasetSnapshot(model, {}, new Date(), await database())).id,
  ).toBe(snap.id);
});
test("direct uploads work before the first experiment or version and empty tags never block deletion", async () => {
  const { id: model } = await createModel({
    id: "cold-corpus",
    name: "Cold corpus",
    classes: ["seed"],
  });
  await createModelTag({ model, name: "冬季 2" });
  const [digest] = await storeTexts(["cold-corpus-image"]);
  const request = {
    model,
    images: [{ digest: digest!, filename: "first.jpg" }],
  };
  const results = await Promise.all([
    addModelSamples(request),
    addModelSamples(request),
  ]);
  expect(results.map((r) => r.added).sort()).toEqual([0, 1]);
  await expect(deleteModel({ model })).rejects.toMatchObject({
    category: "conflict",
  });
  await removeModelSamples({ model, digests: [digest!] });
  await deleteModel({ model });
});
test("sources from another model cannot join the corpus", async () => {
  const observed = await observeSamples("foreign-source", [
    "foreign-source-photo",
  ]);
  const { id: model } = await createModel({
    id: "other-corpus",
    name: "Other corpus",
    classes: ["seed"],
  });
  await expect(
    addModelSamples({ model, images: observed.images, newTag: "foreign" }),
  ).rejects.toMatchObject({ category: "invalid_request" });
  await expect(
    addModelSamples({
      model,
      images: [
        {
          experiment: observed.experiment.id,
          observationImage: crypto.randomUUID(),
        },
      ],
    }),
  ).rejects.toMatchObject({ code: "experiment_observation_image_not_found" });
});

test("tag creation and renaming reserve the model ID case-insensitively", async () => {
  const { id: model } = await createModel({
    id: "reserved-tag",
    name: "Reserved tag",
    classes: ["seed"],
  });
  await expect(
    createModelTag({ model, name: " Reserved-Tag " }),
  ).rejects.toThrow("Tag name cannot match the model ID");
  const tag = await createModelTag({ model, name: "ordinary" });
  await expect(
    renameModelTag({ model, tag: tag.id, name: "RESERVED-TAG" }),
  ).rejects.toThrow("Tag name cannot match the model ID");
});

contendedTest(
  "corpus serialization allows a concurrent annotation revision and head to acquire FK key-share locks",
  async () => {
    const { id: model } = await createModel({
      id: "corpus-annotation-lock",
      name: "Corpus annotation lock",
      classes: ["seed"],
    });
    const [digest] = await storeTexts(["corpus-fk-photo"]);
    await transaction(async (corpus) => {
      await lockCorpus(model, corpus);
      await transaction(async (writer) => {
        await writer.execute(sql`set local lock_timeout = '2s'`);
        await insertImportedAnnotations(
          model,
          [
            {
              schemaVersion: 1,
              image: {
                digest: digest!,
                width: FIXTURE_EDGE,
                height: FIXTURE_EDGE,
              },
              instances: [],
            },
          ],
          new Date(),
          writer,
        );
      });
    });
  },
);
