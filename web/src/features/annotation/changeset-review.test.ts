import { expect, test } from "bun:test";

import { expectIsolatedRun } from "../../../test/isolated";
import {
  batchState,
  initialScanQueue,
  sortBatches,
} from "../../domain/annotation/changesets";
import { datasetImageNote, datasetImageState } from "../datasets/image-state";
import {
  type BatchDetail,
  type BatchSummary,
  batchImages,
  batchTitle,
  type ChangeRow,
  changeCounts,
  nextAfter,
  queueOf,
} from "./review-queue";

test("change review: queues, keys after a click, comparison modes, batch commands and trial training", () =>
  expectIsolatedRun("test/spot-review.tsx", [], "spot review complete"));

test("whole-image review of an initial scan confirms an image and moves on", () =>
  expectIsolatedRun("test/sweep-review.tsx", [], "sweep review complete"));

const summary = (over: Partial<BatchSummary>): BatchSummary =>
  ({
    id: "b",
    title: "",
    modelId: "m",
    actor: "agent",
    instructionsHash: "h",
    frozen: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    images: 1,
    valImages: 0,
    initial: true,
    unconfirmedScans: 0,
    waitingImages: 0,
    filename: "dish.jpg",
    ops: 0,
    pending: 0,
    pendingCheck: 0,
    applied: 0,
    rejected: 0,
    reverted: 0,
    ...over,
  }) as BatchSummary;

test("a batch waits while changes or scans wait, and is done otherwise", () => {
  expect(batchState(summary({ pending: 2 }))).toBe("pending");
  expect(batchState(summary({ pending: 1, applied: 1 }))).toBe("partial");
  expect(batchState(summary({ unconfirmedScans: 1 }))).toBe("pending");
  expect(batchState(summary({ applied: 3 }))).toBe("done");
});

test("waiting batches come first, newest first in each group", () => {
  const order = sortBatches([
    summary({ id: "old-done", createdAt: "2026-11-01T00:00:00Z" }),
    summary({ id: "new-done", createdAt: "2026-12-02T00:00:00Z" }),
    summary({ id: "old-open", pending: 1, createdAt: "2026-10-01T00:00:00Z" }),
    summary({ id: "new-open", pending: 1, createdAt: "2026-11-15T00:00:00Z" }),
  ]).map((batch) => batch.id);
  expect(order).toEqual(["new-open", "old-open", "new-done", "old-done"]);
});

test("waiting initial scans queue up newest first, keeping the batch on view", () => {
  const batches = [
    summary({ id: "done", applied: 1, createdAt: "2026-12-03T00:00:00Z" }),
    summary({ id: "newest", pending: 1, createdAt: "2026-12-02T00:00:00Z" }),
    summary({
      id: "calibration",
      initial: false,
      pending: 1,
      createdAt: "2026-12-02T12:00:00Z",
    }),
    summary({
      id: "older",
      unconfirmedScans: 1,
      createdAt: "2026-12-01T00:00:00Z",
    }),
  ];
  expect(initialScanQueue(batches).map((batch) => batch.id)).toEqual([
    "newest",
    "older",
  ]);
  expect(initialScanQueue(batches, "done").map((batch) => batch.id)).toEqual([
    "done",
    "newest",
    "older",
  ]);
});

test("an untitled batch is named by its kind and what it touches, never by an identifier", () => {
  const one = batchTitle(summary({}));
  expect(one).toContain("dish.jpg");
  const many = batchTitle(summary({ images: 3, initial: false }));
  expect(many).toContain("3");
  expect(many).not.toContain("dish.jpg");
  expect(batchTitle(summary({ title: "Fix dead seeds" }))).toBe(
    "Fix dead seeds",
  );
});

const box = {
  id: "x",
  class: "seed",
  bbox: { x: 0, y: 0, width: 1, height: 1 },
};
const row = (over: Partial<ChangeRow>): ChangeRow =>
  ({
    id: "r",
    position: 1,
    changesetId: "b",
    imageId: "i",
    op: { type: "add", box },
    delta: { before: [], after: [box] },
    status: "pending",
    conflict: null,
    decidedBy: null,
    ...over,
  }) as ChangeRow;

test("pending changes split into those to check and high-confidence ones", () => {
  expect(queueOf(row({}))).toBe("certain");
  expect(queueOf(row({ op: { type: "add", box, uncertain: true } }))).toBe(
    "check",
  );
  expect(queueOf(row({ op: { type: "flag", point: { x: 1, y: 1 } } }))).toBe(
    "check",
  );
  expect(queueOf(row({ conflict: "pending-overlap" }))).toBe("check");
  for (const status of ["applied", "rejected", "reverted"] as const)
    expect(queueOf(row({ status }))).toBe("done");
});

test("after a decision the next change in the queue comes up", () => {
  const rows = ["a", "b", "c"].map((id) => row({ id }));
  expect(nextAfter(rows, "a")).toBe("b");
  expect(nextAfter(rows, "c")).toBe("b");
  expect(nextAfter(rows.slice(0, 1), "a")).toBeNull();
  expect(nextAfter(rows, "gone")).toBe("a");
});

test("an image's changes sum up as added, changed and removed boxes", () => {
  expect(
    changeCounts([
      row({}),
      row({ op: { type: "remove", boxId: "x" } }),
      row({ op: { type: "update", boxId: "x", class: "dead" } }),
      row({ op: { type: "flag", boxId: "x" } }),
    ]),
  ).toEqual({ added: 1, changed: 1, removed: 1 });
});

test("a scanned image waits on pending changes or an unconfirmed empty scan", () => {
  const image = {
    imageId: "i",
    changesetId: "b",
    baseRevisionId: null,
    fullScan: true,
    complete: false,
    revisionId: null,
    coverageFromThisBatch: false,
  };
  const detail = {
    images: [
      image,
      { ...image, imageId: "empty" },
      { ...image, imageId: "done", complete: true },
    ],
    ops: [row({ op: { type: "add", box, uncertain: true } }), row({ id: "s" })],
  } as unknown as BatchDetail;
  expect(batchImages(detail)).toEqual([
    { imageId: "i", pending: 2, checks: 1, coverage: null, waiting: true },
    {
      imageId: "empty",
      pending: 0,
      checks: 0,
      coverage: "apply",
      waiting: true,
    },
    {
      imageId: "done",
      pending: 0,
      checks: 0,
      coverage: null,
      waiting: false,
    },
  ]);
});

test("dataset images fall into four states, with what the state leaves unsaid as a note", () => {
  const image = {
    reviewCount: null,
    proposalCount: null,
    detectionCount: null,
  };
  expect(datasetImageState({ ...image, reviewCount: 3 })).toBe("reviewed");
  expect(datasetImageState({ ...image, proposalCount: 3 })).toBe("proposed");
  expect(datasetImageState({ ...image, detectionCount: 3 })).toBe("detected");
  expect(datasetImageState(image)).toBe("unread");
  const partial = { ...image, partial: true, detectionCount: 2 };
  expect(datasetImageState(partial)).toBe("detected");
  expect(datasetImageNote(partial)).toBe("partial");
  const applied = { ...image, aiApplied: true, reviewCount: 4 };
  expect(datasetImageState(applied)).toBe("proposed");
  expect(datasetImageNote(applied)).toBe("ai-applied");
  expect(datasetImageNote({ ...image, reviewCount: 1 })).toBeNull();
});
