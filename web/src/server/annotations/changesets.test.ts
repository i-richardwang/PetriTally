import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import type { SemanticOp } from "../../domain/annotation/changesets";
import { DEFAULT_MODEL_ANNOTATION } from "../../domain/models/schema";
import {
  createAnnotationRun,
  inspectRegion,
  nextAnnotationTask,
  submitProposal,
} from "../annotation-runs/public";
import { savePreview } from "../annotation-runs/tasks";
import { database, transaction } from "../infra/db/client";
import {
  annotationRevisions,
  changesetImages,
  datasetImages,
  models,
} from "../infra/db/schema";
import { observeTextsIntoDataset } from "../testing/datasets";
import { traditionalVersion } from "../testing/models";
import { createDatasetSnapshot } from "../training/snapshots";
import { decideChanges } from "./adoption";
import { changesetDetail, readChangesetOp } from "./changeset-queries";
import { appendChanges, createChangeset } from "./changesets";
import { storeAnnotation } from "./documents";
import { createGrant, modelGrants } from "./grants";
import { canonical } from "./revisions";

const box = (id: string, x: number) => ({
  id,
  class: "ungerminated",
  bbox: { x, y: 3, width: 4, height: 6 },
});
async function fixture(name: string) {
  const version = await traditionalVersion(name, "v1");
  const { modelId } = version;
  const seeded = await observeTextsIntoDataset(
    name,
    [`${name}a`, `${name}b`, `${name}c`],
    version,
  );
  const ref = { modelId, digest: seeded.digests[0]! },
    db = await database();
  async function draft(ops: SemanticOp[], digest = ref.digest) {
    const batch = await createChangeset(modelId, name, "agent");
    await appendChanges(
      batch.id,
      digest,
      (await canonical({ modelId, digest }, db))?.revisionId ?? null,
      ops,
      "agent",
    );
    return batch;
  }
  return { ref, db, draft, ...seeded };
}
test("overlapping drafts coexist; a stale compound edit preserves its sources and a later independent add succeeds", async () => {
  const { ref, db, draft } = await fixture("revision-conflict");
  const a = box("a", 2),
    b = box("b", 4);
  await storeAnnotation(ref, [a, b], null);
  const batch = await draft([
    { type: "merge", sourceBoxIds: ["a", "b"], kept: a },
    { type: "add", box: box("c", 40) },
  ]);
  const other = await draft([{ type: "update", boxId: "b", class: "empty" }]);
  await Promise.all(
    [batch, other].map((s) => decideChanges(s.id, "agent", { kind: "submit" })),
  );
  expect((await changesetDetail(batch.id, db)).ops[0]?.conflict).toBe(
    "pending-overlap",
  );
  await decideChanges(other.id, "reviewer", { kind: "apply" });
  await decideChanges(batch.id, "reviewer", { kind: "apply" });
  expect(
    (await changesetDetail(batch.id, db)).ops.map((o) => [
      o.status,
      o.conflict,
    ]),
  ).toEqual([
    ["pending", "source-changed"],
    ["applied", null],
  ]);
  expect(
    (await canonical(ref, db))?.document.instances.map((b) => b.id),
  ).toEqual(["a", "b", "c"]);
});
test("grant quantity is shared across concurrent submissions; flags and uncertain changes stay pending", async () => {
  const { ref, db, draft } = await fixture("revision-grant");
  const a = await draft([
    { type: "add", box: box("a", 2) },
    { type: "flag", point: { x: 1, y: 1 } },
    { type: "add", box: box("c", 50), uncertain: true },
  ]);
  const b = await draft([{ type: "add", box: box("b", 25) }]);
  await createGrant(
    {
      modelId: ref.modelId,
      instructionsHash: a.instructionsHash,
      allowed: ["add"],
      cap: 1,
      datasetId: null,
      split: null,
    },
    "reviewer",
  );
  await Promise.all(
    [a, b].map((s) => decideChanges(s.id, "agent", { kind: "submit" })),
  );
  expect((await modelGrants(ref.modelId))[0]?.remaining).toBe(0);
  const current = await canonical(ref, db);
  expect(current).toMatchObject({ aiApplied: true, complete: false });
  expect(current?.document.instances).toHaveLength(1);
  const [revision] = await db
    .select()
    .from(annotationRevisions)
    .where(eq(annotationRevisions.id, current!.revisionId!));
  expect(revision).toMatchObject({
    actor: "agent",
    source: "grant",
    grantId: expect.any(String),
  });
  await expect(
    db
      .update(annotationRevisions)
      .set({ actor: "reviewer" })
      .where(eq(annotationRevisions.id, revision!.id))
      .execute(),
  ).rejects.toThrow();
  expect(
    (await changesetDetail(a.id, db)).ops.slice(1).map((o) => o.status),
  ).toEqual(["pending", "pending"]);
});
test("revert preserves later edits even after the human restores identical coordinates", async () => {
  const { ref, db, draft } = await fixture("revision-undo");
  const a = box("a", 1),
    b = box("b", 35);
  await storeAnnotation(ref, [], null);
  const batch = await draft([
    { type: "add", box: a },
    { type: "add", box: b },
  ]);
  await decideChanges(batch.id, "agent", { kind: "submit" });
  await decideChanges(batch.id, "reviewer", { kind: "apply" });
  const moved = [{ ...a, class: "empty" }, b];
  await storeAnnotation(ref, moved, [a, b]);
  await storeAnnotation(ref, [a, b], moved);
  await decideChanges(batch.id, "reviewer", { kind: "revert" });
  expect((await canonical(ref, db))?.document.instances).toEqual([a]);
  expect(
    (await changesetDetail(batch.id, db)).ops.map((o) => [
      o.status,
      o.conflict,
    ]),
  ).toEqual([
    ["applied", "later-edit"],
    ["reverted", null],
  ]);
});
test("a trial freezes only train corrections, excludes partial cold starts, and leaves both the baseline and canonical reviews intact", async () => {
  const { ref, db, digests, dataset, draft } = await fixture("revision-trial");
  for (const digest of digests.slice(0, 2))
    await storeAnnotation(
      { ...ref, digest },
      [box("original", 2)],
      null,
      "reviewer",
      true,
    );
  const partial = await draft(
    [{ type: "add", box: box("partial", 1) }],
    digests[2]!,
  );
  await decideChanges(partial.id, "agent", { kind: "submit" });
  await decideChanges(partial.id, "reviewer", { kind: "apply" });
  const baseline = await transaction((db) =>
    createDatasetSnapshot(dataset.id, new Date(), db),
  );
  expect(baseline.images).toHaveLength(2);
  const batch = await createChangeset(ref.modelId, "trial", "agent");
  for (const image of baseline.images)
    await appendChanges(
      batch.id,
      image.digest,
      (await canonical({ ...ref, digest: image.digest }, db))!.revisionId,
      [{ type: "add", box: box("extra", 49) }],
      "agent",
    );
  await decideChanges(batch.id, "agent", { kind: "submit" });
  const trial = await transaction((db) =>
    createDatasetSnapshot(dataset.id, new Date(), db, {
      changesetId: batch.id,
      split: "train",
    }),
  );
  expect(trial.id).not.toBe(baseline.id);
  for (const image of trial.images) {
    expect(image.annotation.instances).toHaveLength(
      image.split === "train" ? 2 : 1,
    );
    expect(
      (await canonical({ ...ref, digest: image.digest }, db))?.document
        .instances,
    ).toHaveLength(1);
  }
  expect(
    (
      await transaction((db) =>
        createDatasetSnapshot(dataset.id, new Date(), db),
      )
    ).id,
  ).toBe(baseline.id);
  const trainImage = baseline.images.find((image) => image.split === "train")!;
  const selected = (await changesetDetail(batch.id, db)).ops
    .filter((o) => o.imageId === trainImage.digest)
    .map((o) => o.id);
  await decideChanges(batch.id, "reviewer", { kind: "apply", ids: selected });
  const adoptedTrial = await transaction((db) =>
    createDatasetSnapshot(dataset.id, new Date(), db, {
      changesetId: batch.id,
      split: "train",
    }),
  );
  expect(adoptedTrial.id).toBe(trial.id);
});
test("a changed instruction hash invalidates an outstanding grant", async () => {
  const { ref, db, draft } = await fixture("revision-stale");
  const batch = await draft([{ type: "add", box: box("a", 3) }]);
  await createGrant(
    {
      modelId: ref.modelId,
      datasetId: null,
      split: null,
      allowed: ["add"],
      cap: 1,
      instructionsHash: batch.instructionsHash,
    },
    "reviewer",
  );
  const [model] = await db
    .select()
    .from(models)
    .where(eq(models.id, ref.modelId));
  await db
    .update(models)
    .set({
      annotation: {
        ...model!.annotation,
        instructions: "Count only fully visible seeds.",
      },
    })
    .where(eq(models.id, ref.modelId));
  await decideChanges(batch.id, "agent", { kind: "submit" });
  expect(await canonical(ref, db)).toBeNull();
  expect(await modelGrants(ref.modelId)).toHaveLength(0);
});

test("train authorization excludes validation, preserves remaining capacity, and records its human issuer", async () => {
  const { db, ref, dataset, digests, draft } = await fixture("grant-split");
  for (const digest of digests)
    await storeAnnotation({ ...ref, digest }, [], null, "reviewer", true);
  const baseline = await transaction((tx) =>
    createDatasetSnapshot(dataset.id, new Date(), tx),
  );
  const train = baseline.images.find((i) => i.split === "train")!,
    val = baseline.images.find((i) => i.split === "val")!;
  const batch = await draft([{ type: "add", box: box("t", 2) }], train.digest);
  await appendChanges(
    batch.id,
    val.digest,
    (await canonical({ ...ref, digest: val.digest }, db))!.revisionId,
    [{ type: "add", box: box("v", 3) }],
    "agent",
  );
  await createGrant(
    {
      modelId: ref.modelId,
      datasetId: dataset.id,
      split: "train",
      cap: 2,
      instructionsHash: batch.instructionsHash,
      allowed: ["add"],
    },
    "reviewer",
  );
  await decideChanges(batch.id, "agent", { kind: "submit" });
  const detail = await changesetDetail(batch.id, db);
  expect(detail.ops.map((o) => o.status)).toEqual(["applied", "pending"]);
  expect(await modelGrants(ref.modelId)).toMatchObject([
    { remaining: 1, actor: "reviewer", datasetName: dataset.name },
  ]);
  await decideChanges(batch.id, "reviewer", { kind: "revert" });
  expect(await canonical({ ...ref, digest: train.digest }, db)).toMatchObject({
    complete: true,
    aiApplied: false,
    document: { instances: [] },
  });
});

test.each(["apply", "reject", "reject-all"] as const)(
  "a full scan with a false positive completes when the last decision is %s",
  async (last) => {
    const { ref, db, dataset, digests } = await fixture(
      `scan-resolution-${last}`,
    );
    for (const digest of digests.slice(1))
      await storeAnnotation({ ...ref, digest }, [], null, "reviewer", true);
    const baseline = await transaction((tx) =>
      createDatasetSnapshot(dataset.id, new Date(), tx),
    );
    await db
      .update(models)
      .set({
        annotation: {
          ...DEFAULT_MODEL_ANNOTATION,
          instructions: "Box the seeds.",
        },
      })
      .where(eq(models.id, ref.modelId));
    const run = await createAnnotationRun({ ref, input: null, scope: null });
    const { taskId } = await nextAnnotationTask(ref);
    const preview = await savePreview(taskId, {
      instances: [
        { id: "actual", class: "ungerminated", box_2d: [100, 100, 200, 200] },
        {
          id: "false-positive",
          class: "ungerminated",
          box_2d: [600, 600, 700, 700],
        },
      ],
    });
    await submitProposal(taskId, preview.proposalId);
    const rows = (await changesetDetail(run.id, db)).ops;
    expect(rows).toHaveLength(2);
    const trial = await transaction((tx) =>
      createDatasetSnapshot(dataset.id, new Date(), tx, {
        changesetId: run.id,
      }),
    );
    expect(
      trial.images.find((i) => i.digest === ref.digest)?.annotation.instances,
    ).toHaveLength(2);
    for (const image of baseline.images)
      expect(trial.images.find((i) => i.digest === image.digest)?.split).toBe(
        image.split,
      );
    const [membership] = await db
      .select()
      .from(datasetImages)
      .where(eq(datasetImages.imageId, ref.digest));
    expect(membership!.split).toBeNull();
    expect(await canonical(ref, db)).toBeNull();
    const decide = (kind: "apply" | "reject") =>
      decideChanges(run.id, "reviewer", {
        kind,
        ids: [rows[kind === "apply" ? 0 : 1]!.id],
      });
    if (last === "reject-all") {
      await decideChanges(run.id, "reviewer", { kind: "reject" });
      expect(await canonical(ref, db)).toMatchObject({
        complete: true,
        document: { instances: [] },
      });
      await decideChanges(run.id, "reviewer", { kind: "revert" });
      expect((await canonical(ref, db))?.complete).toBe(false);
      return;
    }
    await decide(last === "apply" ? "reject" : "apply");
    expect((await canonical(ref, db))?.complete ?? false).toBe(false);
    if (last === "apply") {
      const trialAfterReject = await transaction((tx) =>
        createDatasetSnapshot(dataset.id, new Date(), tx, {
          changesetId: run.id,
          opIds: [rows[0]!.id],
        }),
      );
      expect(
        trialAfterReject.images.find((i) => i.digest === ref.digest)?.annotation
          .instances,
      ).toEqual(rows[0]!.delta.after);
    }
    await decide(last);
    expect(await canonical(ref, db)).toMatchObject({
      complete: true,
      document: { instances: rows[0]!.delta.after },
    });
    const snapshot = await transaction((tx) =>
      createDatasetSnapshot(dataset.id, new Date(), tx),
    );
    expect(
      snapshot.images.find((i) => i.digest === ref.digest)?.annotation
        .instances,
    ).toEqual(rows[0]!.delta.after);
    await decideChanges(run.id, "reviewer", { kind: "revert" });
    expect((await canonical(ref, db))?.complete).toBe(false);
  },
);

test("human adoption can resolve an occupied site, bare flags require dismissal, and spot crops preserve the recorded decision", async () => {
  const { ref, db, draft, dataset, digests } = await fixture("crowded-spot");
  const neighbor = box("neighbor", 4),
    proposed = box("proposed", 5);
  await storeAnnotation(ref, [neighbor], null, "reviewer", true);
  await storeAnnotation(
    { ...ref, digest: digests[1]! },
    [],
    null,
    "reviewer",
    true,
  );
  const batch = await draft([
    { type: "add", box: proposed },
    { type: "flag", point: { x: 40, y: 30 } },
  ]);
  await createGrant(
    {
      modelId: ref.modelId,
      instructionsHash: batch.instructionsHash,
      cap: 2,
      allowed: ["add"],
      datasetId: null,
      split: null,
    },
    "reviewer",
  );
  await decideChanges(batch.id, "agent", { kind: "submit" });
  const [add, flag] = (await changesetDetail(batch.id, db)).ops;
  expect(add).toMatchObject({ status: "pending", conflict: "site-occupied" });
  await expect(
    transaction((tx) =>
      createDatasetSnapshot(dataset.id, new Date(), tx, {
        changesetId: batch.id,
      }),
    ),
  ).rejects.toThrow("Trial changes conflict");
  const roi = { roi: proposed.bbox };
  const expectedBefore = (await inspectRegion(ref, roi)).before;
  await decideChanges(batch.id, "reviewer", {
    kind: "apply",
    ids: [add!.id],
    reclassify: "empty",
  });
  await decideChanges(batch.id, "reviewer", { kind: "apply" });
  expect((await changesetDetail(batch.id, db)).ops[1]!.status).toBe("pending");
  expect((await canonical(ref, db))!.document.instances).toEqual([
    neighbor,
    { ...proposed, class: "empty" },
  ]);
  const expectedAfter = (await inspectRegion(ref, roi)).before;
  expect(expectedAfter.equals(expectedBefore)).toBe(false);
  for (const status of ["applied", "reverted"]) {
    if (status === "reverted")
      await decideChanges(batch.id, "reviewer", {
        kind: "revert",
        ids: [add!.id],
      });
    const row = await readChangesetOp(batch.id, add!.id);
    expect(row.delta.after[0]?.class).toBe("empty");
    const crop = await inspectRegion(ref, roi, row);
    expect(crop.before.equals(expectedBefore)).toBe(true);
    expect(crop.after.equals(expectedAfter)).toBe(true);
  }
  await decideChanges(batch.id, "reviewer", {
    kind: "reject",
    ids: [flag!.id],
  });
  expect((await changesetDetail(batch.id, db)).ops[1]!.status).toBe("rejected");
});

test("a merge grant permits deduplication and charges geometry only when authorized", async () => {
  const { ref, db, draft, digests } = await fixture("merge-geometry");
  const a = box("a", 4),
    b = box("b", 5);
  for (const digest of digests)
    await storeAnnotation({ ...ref, digest }, [a, b], null);
  for (const [index, digest] of digests.entries()) {
    const kept = index === 0 ? a : box("a", 8);
    const batch = await draft(
      [{ type: "merge", sourceBoxIds: ["a", "b"], kept }],
      digest,
    );
    if (index !== 1)
      await createGrant(
        {
          modelId: ref.modelId,
          instructionsHash: batch.instructionsHash,
          cap: 3,
          allowed: index === 0 ? ["merge"] : ["merge", "update-bbox"],
          datasetId: null,
          split: null,
        },
        "reviewer",
      );
    await decideChanges(batch.id, "agent", { kind: "submit" });
    expect((await changesetDetail(batch.id, db)).ops[0]?.status).toBe(
      index === 1 ? "pending" : "applied",
    );
    expect(
      (await canonical({ ...ref, digest }, db))?.document.instances,
    ).toEqual(index === 1 ? [a, b] : [kept]);
  }
});

test.each(["point", "box"] as const)(
  "full scan completion waits for its final %s flag",
  async (anchor) => {
    const { ref, db, draft, digests, dataset } = await fixture(
      `full-scan-flag-${anchor}`,
    );
    for (const digest of digests.slice(1))
      await storeAnnotation({ ...ref, digest }, [], null, "reviewer", true);
    const existing = box("inspected", 10);
    if (anchor === "box") {
      const prior = await draft([{ type: "add", box: existing }]);
      await decideChanges(prior.id, "agent", { kind: "submit" });
      await decideChanges(prior.id, "reviewer", { kind: "apply" });
    }
    const batch = await draft([
      { type: "add", box: box("new", 30) },
      anchor === "point"
        ? { type: "flag", point: { x: 52, y: 20 } }
        : { type: "flag", boxId: existing.id },
    ]);
    // Seed scan evidence for the composite batch. Ordinary MCP appends carry partial coverage.
    await db
      .update(changesetImages)
      .set({ fullScan: true })
      .where(eq(changesetImages.changesetId, batch.id));
    await decideChanges(batch.id, "agent", { kind: "submit" });
    const [add, flag] = (await changesetDetail(batch.id, db)).ops;
    await decideChanges(batch.id, "reviewer", {
      kind: "apply",
      ids: [add!.id],
    });
    expect((await canonical(ref, db))?.complete).toBe(false);
    const snapshot = () =>
      transaction((tx) => createDatasetSnapshot(dataset.id, new Date(), tx));
    expect((await snapshot()).images.map((i) => i.digest)).not.toContain(
      ref.digest,
    );
    await expect(
      transaction((tx) =>
        createDatasetSnapshot(dataset.id, new Date(), tx, {
          changesetId: batch.id,
        }),
      ),
    ).rejects.toThrow("No eligible changes");
    await decideChanges(batch.id, "reviewer", {
      kind: anchor === "box" ? "apply" : "reject",
      ids: [flag!.id],
    });
    const detail = await changesetDetail(batch.id, db);
    expect(detail.images[0]).toMatchObject({
      complete: true,
      coverageFromThisBatch: true,
    });
    expect((await snapshot()).images.map((i) => i.digest)).toContain(
      ref.digest,
    );
    const verified = (await canonical(ref, db))!.document.instances;
    await storeAnnotation(ref, verified, verified);
    expect((await changesetDetail(batch.id, db)).images[0]).toMatchObject({
      complete: true,
      coverageFromThisBatch: false,
    });
  },
);

test("acknowledging a box records the observed flag without making it a later box edit", async () => {
  const { ref, db, draft } = await fixture("flag-acknowledgement");
  await storeAnnotation(ref, [], null);
  const added = box("seed", 3);
  const add = await draft([{ type: "add", box: added }]);
  await decideChanges(add.id, "agent", { kind: "submit" });
  await decideChanges(add.id, "reviewer", { kind: "apply" });
  const flag = {
    type: "flag",
    boxId: added.id,
    reason: "Check emergence",
  } as const;
  const note = await draft([flag]);
  await decideChanges(note.id, "agent", { kind: "submit" });
  await decideChanges(note.id, "reviewer", { kind: "apply" });
  const [row] = (await changesetDetail(note.id, db)).ops;
  const [revision] = await db
    .select()
    .from(annotationRevisions)
    .where(eq(annotationRevisions.opId, row!.id));
  expect(revision).toMatchObject({
    ops: [flag],
    delta: { before: [], after: [] },
    source: "human",
    actor: "reviewer",
  });
  expect(await readChangesetOp(note.id, row!.id)).toMatchObject({
    delta: { before: [added], after: [added] },
    recorded: true,
  });

  await decideChanges(add.id, "reviewer", { kind: "revert" });
  expect((await canonical(ref, db))?.document.instances).toEqual([]);
  await decideChanges(note.id, "reviewer", { kind: "revert" });
  expect((await changesetDetail(note.id, db)).ops[0]?.status).toBe("reverted");
  expect((await canonical(ref, db))?.document.instances).toEqual([]);
});

test("editing a partial annotation preserves coverage until explicit whole-image confirmation", async () => {
  const { ref, db, draft } = await fixture("partial-save");
  const a = box("a", 1),
    b = box("b", 21);
  const batch = await draft([{ type: "add", box: a }]);
  await decideChanges(batch.id, "agent", { kind: "submit" });
  await decideChanges(batch.id, "reviewer", { kind: "apply" });
  await storeAnnotation(ref, [a, b], [a]);
  expect((await canonical(ref, db))!.complete).toBe(false);
  await storeAnnotation(ref, [a, b], [a, b], "reviewer", true);
  const current = (await canonical(ref, db))!;
  const [revision] = await db
    .select()
    .from(annotationRevisions)
    .where(eq(annotationRevisions.id, current.revisionId));
  expect(revision).toMatchObject({
    source: "human",
    beforeComplete: false,
    complete: true,
    ops: [],
  });
});

test("scoped adoption checks live memberships and unscoped adoption clears scope conflicts", async () => {
  const { ref, db, draft, dataset, version } = await fixture("shared-apply");
  const batch = await draft([{ type: "add", box: box("seed", 4) }]);
  const scope = { datasetId: dataset.id, split: null };
  const shared = await observeTextsIntoDataset(
    "also-validation",
    ["shared-applya"],
    version,
  );
  await db
    .update(datasetImages)
    .set({ split: "val" })
    .where(eq(datasetImages.datasetId, shared.dataset.id));
  await createGrant(
    {
      modelId: ref.modelId,
      ...scope,
      allowed: ["add"],
      instructionsHash: batch.instructionsHash,
      cap: 1,
    },
    "reviewer",
  );
  await decideChanges(batch.id, "agent", { kind: "submit" });
  expect(await canonical(ref, db)).toBeNull();
  for (const [filter, conflict] of [
    [scope, "scope-shared"],
    [{ ...scope, split: "train" as const }, "scope-outside"],
  ] as const) {
    await decideChanges(batch.id, "reviewer", {
      kind: "apply",
      scope: filter,
    });
    expect((await changesetDetail(batch.id, db)).ops[0]).toMatchObject({
      status: "pending",
      conflict,
    });
    expect(await canonical(ref, db)).toBeNull();
  }
  await decideChanges(batch.id, "reviewer", { kind: "apply" });
  expect((await changesetDetail(batch.id, db)).ops[0]).toMatchObject({
    status: "applied",
    conflict: null,
  });
});

test("an overlapping split stays pending under a grant until a human accepts it", async () => {
  const { ref, db, draft } = await fixture("split-overlap");
  const a = box("source", 4);
  const sibling = { ...a, id: "sibling" };
  await storeAnnotation(ref, [a], null);
  const batch = await draft([
    { type: "split", sourceBoxId: a.id, boxes: [a, sibling] },
  ]);
  await createGrant(
    {
      modelId: ref.modelId,
      datasetId: null,
      split: null,
      allowed: ["split"],
      instructionsHash: batch.instructionsHash,
      cap: 1,
    },
    "reviewer",
  );
  await decideChanges(batch.id, "agent", { kind: "submit" });
  expect((await changesetDetail(batch.id, db)).ops[0]).toMatchObject({
    status: "pending",
    conflict: "site-occupied",
  });
  expect((await modelGrants(ref.modelId))[0]?.remaining).toBe(1);
  expect((await canonical(ref, db))!.document.instances).toEqual([a]);
  await decideChanges(batch.id, "reviewer", { kind: "apply" });
  expect((await canonical(ref, db))!.document.instances).toEqual([a, sibling]);
});

test("an uncertain replacement interlocks a separately authorized removal", async () => {
  const { ref, db, draft } = await fixture("interlocked-replacement");
  const old = box("old", 2);
  const replacement = box("replacement", 4);
  await storeAnnotation(ref, [old], null);
  const batch = await draft([
    { type: "add", box: replacement, uncertain: true },
    { type: "remove", boxId: old.id },
  ]);
  await createGrant(
    {
      modelId: ref.modelId,
      datasetId: null,
      split: null,
      allowed: ["remove"],
      cap: 1,
      instructionsHash: batch.instructionsHash,
    },
    "reviewer",
  );
  await decideChanges(batch.id, "agent", { kind: "submit" });
  expect((await changesetDetail(batch.id, db)).ops).toMatchObject([
    { status: "pending" },
    { status: "pending", conflict: "pending-overlap" },
  ]);
  expect((await canonical(ref, db))?.document.instances).toEqual([old]);
});

test("a moved source ID cannot occupy another seed under a grant or trial overlay", async () => {
  const { ref, db, dataset, digests, draft } = await fixture("moved-source");
  const source = box("source", 3),
    neighbor = box("neighbor", 20);
  await storeAnnotation(ref, [source, neighbor], null, "reviewer", true);
  for (const digest of digests.slice(1))
    await storeAnnotation({ ...ref, digest }, [], null, "reviewer", true);
  const batch = await draft([
    { type: "update", boxId: source.id, bbox: neighbor.bbox },
  ]);
  await createGrant(
    {
      modelId: ref.modelId,
      datasetId: null,
      split: null,
      allowed: ["update-bbox"],
      cap: 1,
      instructionsHash: batch.instructionsHash,
    },
    "reviewer",
  );
  await decideChanges(batch.id, "agent", { kind: "submit" });
  expect((await changesetDetail(batch.id, db)).ops[0]).toMatchObject({
    status: "pending",
    conflict: "site-occupied",
  });
  await expect(
    transaction((tx) =>
      createDatasetSnapshot(dataset.id, new Date(), tx, {
        changesetId: batch.id,
      }),
    ),
  ).rejects.toThrow("Trial changes conflict");
  expect((await canonical(ref, db))?.document.instances).toEqual([
    source,
    neighbor,
  ]);
});

test("training includes a new human draft only after whole-image confirmation", async () => {
  const { ref, dataset, digests } = await fixture("training-coverage");
  for (const digest of digests.slice(1))
    await storeAnnotation({ ...ref, digest }, [], null, "reviewer", true);
  const eligible = async () =>
    (
      await transaction((tx) =>
        createDatasetSnapshot(dataset.id, new Date(), tx),
      )
    ).images.map((image) => image.digest);
  const instances = [box("first", 3)];
  await storeAnnotation(ref, instances, null);
  expect(await eligible()).not.toContain(ref.digest);
  await storeAnnotation(ref, instances, instances, "reviewer", true);
  expect(await eligible()).toContain(ref.digest);
  await storeAnnotation(
    ref,
    [{ ...instances[0]!, class: "germinated" }],
    instances,
  );
  expect(await eligible()).toContain(ref.digest);
});

test("a Spot Review decision rechecks the displayed split after the image moves", async () => {
  const { ref, db, draft, dataset } = await fixture("spot-split-change");
  await db
    .update(datasetImages)
    .set({ split: "train" })
    .where(eq(datasetImages.imageId, ref.digest));
  const batch = await draft([{ type: "add", box: box("seed", 4) }]);
  await decideChanges(batch.id, "agent", { kind: "submit" });
  const { ops, memberships } = await changesetDetail(batch.id, db);
  const { split } = memberships.find(
    (member) => member.imageId === ref.digest,
  )!;
  const scope = { datasetId: dataset.id, split };
  await db
    .update(datasetImages)
    .set({ split: "val" })
    .where(eq(datasetImages.imageId, ref.digest));
  await decideChanges(batch.id, "reviewer", {
    kind: "apply",
    ids: [ops[0]!.id],
    reclassify: "empty",
    scope,
  });
  expect((await changesetDetail(batch.id, db)).ops[0]).toMatchObject({
    status: "pending",
    conflict: "scope-outside",
  });
  expect(await canonical(ref, db)).toBeNull();
});
