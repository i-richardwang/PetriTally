/** Isolated DOM harness: an initial scan reviewed image by image on the image workbench. */
import assert from "node:assert/strict";

import { mock } from "bun:test";
import { act, createElement, type ReactNode } from "react";

import type { BatchView } from "../src/features/annotation/review-queue";
import { body, browser, render, unmount, waitFor } from "./dom";

Object.defineProperty(browser.HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get: () => 600,
});
Object.defineProperty(browser.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get: () => 400,
});
Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  value: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
function Passthrough({ children }: { children?: ReactNode }) {
  return createElement("div", null, children);
}
const router = await import("@tanstack/react-router");
mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    children,
    params,
    search,
  }: {
    children?: ReactNode;
    params?: unknown;
    search?: unknown;
  }) =>
    createElement(
      "a",
      {
        "data-params": JSON.stringify(params),
        "data-search": JSON.stringify(search),
      },
      children,
    ),
  useNavigate: () => async () => {},
  useRouter: () => ({ invalidate: async () => {} }),
  useBlocker: () => ({ status: "idle" }),
}));
mock.module("../src/ui/shell/Shell", () => ({
  ShellActions: Passthrough,
  ShellInspectorToggle: Passthrough,
  ShellTrail: ({ status }: { status?: ReactNode }) =>
    createElement("div", null, status),
  useInspectorFold: () => ({ collapsed: false, onCollapsedChange: () => {} }),
}));
const saves: { data: { instances: unknown[]; complete?: true } }[] = [];
mock.module("../src/functions/review", () => ({
  updateAnnotation: async (request: (typeof saves)[number]) => {
    saves.push(request);
    return { status: "saved" };
  },
}));
mock.module("../src/functions/images", () => ({
  createUnclearMark: async () => {},
  removeUnclearMark: async () => {},
}));
mock.module("../src/functions/changesets", () => ({
  getSpotCrop: async () => ({ before: "", after: "" }),
  updateChangeset: async () => {},
}));
mock.module("../src/functions/training", () => ({
  createTrainingRun: async () => ({}),
}));
const { SweepReview } = await import("../src/features/annotation/SweepReview");
const { ReviewInitialScans } =
  await import("../src/features/annotation/BatchList");
const { initialScanQueue } =
  await import("../src/domain/annotation/changesets");
const { SEED_DETECTOR } = await import("../src/domain/models/builtins");
const { m } = await import("../src/paraglide/messages");

const first = "a".repeat(64),
  second = "b".repeat(64);
const frame = { digest: first, width: 1000, height: 800 };
const boxes = [1, 2].map((index) => ({
  id: `ai-${index}`,
  class: SEED_DETECTOR.classes[0]!,
  bbox: { x: 100 * index, y: 100, width: 40, height: 40 },
}));
const batch = {
  id: "5b0e5b0e-0000-4000-8000-000000000001",
  title: "",
  modelId: SEED_DETECTOR.id,
  actor: "agent",
  instructionsHash: "h",
  frozen: true,
  createdAt: new Date(),
};
const scanned = (imageId: string) => ({
  imageId,
  filename: imageId === first ? "dish-1.jpg" : "dish-2.jpg",
  changesetId: batch.id,
  baseRevisionId: null,
  fullScan: true,
  complete: false,
  revisionId: null,
  coverageFromThisBatch: false,
});
const add = (id: string, imageId: string, uncertain = false) => ({
  id,
  position: 1,
  changesetId: batch.id,
  imageId,
  op: { type: "add", box: boxes[0], ...(uncertain ? { uncertain } : {}) },
  delta: { before: [], after: [boxes[0]] },
  status: "pending",
  conflict: null,
  decidedBy: null,
});
const review = {
  revisionId: null,
  complete: false,
  aiApplied: false,
  ref: { digest: first, modelId: SEED_DETECTOR.id },
  filename: "dish-1.jpg",
  width: frame.width,
  height: frame.height,
  detection: null,
  annotation: null,
  progress: null,
  calibration: null as { id: string } | null,
  proposal: {
    changesetId: batch.id,
    createdAt: "2026-12-01T00:00:00Z",
    document: { schemaVersion: 1, image: frame, instances: boxes },
    uncertainIds: ["ai-2"],
  },
};
const view = (
  calibration: { id: string } | null = null,
  {
    images = [scanned(first), scanned(second)],
    ops = [add("a1", first, true), add("a2", first), add("b1", second)],
    initialQueue = null as { id: string; checks: number }[] | null,
  } = {},
) =>
  ({
    model: SEED_DETECTOR,
    summary: { ...batch, initial: true, images: 2 },
    view: "image",
    initialQueue,
    image: { review: { ...review, calibration }, unclear: false },
    detail: {
      batch,
      receipts: [],
      cells: [],
      memberships: [
        {
          imageId: first,
          datasetId: "d",
          name: "Bench",
          split: "train",
          filename: "dish-1.jpg",
        },
        {
          imageId: second,
          datasetId: "d",
          name: "Bench",
          split: "val",
          filename: "dish-2.jpg",
        },
      ],
      images,
      ops,
    },
  }) as unknown as BatchView;

const steps: string[] = [];
const batchSteps: string[] = [];
let onlyChecks: boolean | undefined;
const show = (
  calibration?: { id: string } | null,
  options?: Parameters<typeof view>[1],
) =>
  render(
    createElement(SweepReview, {
      view: view(calibration, options),
      title: "Initial scan",
      onlyChecks: false,
      onOnlyChecksChange: (value: boolean) => {
        onlyChecks = value;
      },
      stepTo: (image: string) => steps.push(image),
      stepToBatch: (id: string) => batchSteps.push(id),
      stepping: false,
      onChanges: () => {},
    }),
  );
const says = (text: string) => body.textContent?.includes(text) ?? false;
const command = (text: string) =>
  Array.from(body.querySelectorAll("button")).find(
    (element) => element.textContent === text,
  );

try {
  await show();
  await waitFor(() => body.querySelector("img"), "the dish");
  assert.ok(
    says(m.annotation_standing_proposal()),
    "the scan's proposal is on view",
  );
  assert.ok(says("1 / 2") || says("1/2"), "the batch position shows");
  const confirm = command(m.batch_confirm_next());
  assert.ok(confirm, "confirming moves on to the next image");
  assert.ok(!says(m.batch_calibration_title()));
  assert.ok(
    !Array.from(body.querySelectorAll("[aria-disabled=true]")).some(
      (element) => element.getAttribute("aria-label") === m.annotation_unlock(),
    ),
    "the scan's boxes can be unlocked for editing",
  );

  await act(async () => {
    browser.window.dispatchEvent(
      new browser.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await waitFor(() => steps.length === 1, "stepped on");
  assert.equal(saves.length, 1);
  assert.equal(saves[0]!.data.complete, true, "Enter confirms the image");
  assert.deepEqual(saves[0]!.data.instances, boxes);
  assert.deepEqual(steps, [second], "the next waiting image comes up");

  const toggle = Array.from(body.querySelectorAll('[role="switch"]'))[0];
  assert.ok(toggle, "a switch keeps to images with checks");
  await act(async () => (toggle as unknown as HTMLElement).click());
  assert.equal(onlyChecks, true);

  await show({ id: "c0ffee00-0000-4000-8000-000000000002" });
  assert.ok(
    says(m.batch_calibration_title()),
    "a calibration waiting on the image is named, without locking it",
  );
  // Scans that arrive one image per batch are reviewed one after another.
  const later = "5b0e5b0e-0000-4000-8000-000000000003",
    last = "5b0e5b0e-0000-4000-8000-000000000004";
  const oneImage = {
    images: [scanned(first)],
    ops: [add("a1", first, true), add("a2", first)],
  };
  await show(null, {
    ...oneImage,
    initialQueue: [
      { id: batch.id, checks: 1 },
      { id: later, checks: 0 },
      { id: last, checks: 2 },
    ],
  });
  await waitFor(() => body.querySelector("img"), "the dish");
  assert.ok(says("1 / 3"), "the footer steps through the waiting scans");
  assert.ok(
    command(m.batch_confirm_next()),
    "confirming moves on to the next waiting scan",
  );
  await act(async () => {
    browser.window.dispatchEvent(
      new browser.KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
      }),
    );
  });
  assert.deepEqual(batchSteps, [later], "the arrow steps to the next scan");
  await act(async () => {
    browser.window.dispatchEvent(
      new browser.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await waitFor(() => batchSteps.length === 2, "stepped to the next scan");
  assert.equal(saves.length, 2);
  assert.equal(saves[1]!.data.complete, true);
  assert.deepEqual(
    batchSteps,
    [later, later],
    "confirming the scan's only image opens the next waiting scan",
  );
  assert.ok(!says(m.batch_back_to_list()));

  // Once the last waiting scan is confirmed, the way back is offered.
  const decided = oneImage.ops.map((row) => ({ ...row, status: "applied" }));
  await show(null, {
    images: oneImage.images,
    ops: decided,
    initialQueue: [{ id: batch.id, checks: 0 }],
  });
  await waitFor(() => body.querySelector("img"), "the dish");
  assert.ok(says(m.batch_back_to_list()), "the batches are a step away");
  assert.ok(says("1 / 1"));
  assert.ok(command(m.batch_confirm_last()), "nothing is left to move on to");

  // The batch list leads into the waiting initial scans, newest first.
  const summary = (over: Record<string, unknown>) => ({
    ...batch,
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
  });
  await render(
    createElement(ReviewInitialScans, {
      modelId: SEED_DETECTOR.id,
      scans: initialScanQueue([
        summary({ id: "done", applied: 1, createdAt: "2026-12-03T00:00:00Z" }),
        summary({
          id: "calibration",
          initial: false,
          pending: 2,
          waitingImages: 1,
        }),
        summary({ id: later, pending: 1, waitingImages: 1 }),
        summary({
          id: last,
          images: 3,
          unconfirmedScans: 2,
          waitingImages: 2,
          createdAt: "2026-12-02T00:00:00Z",
        }),
      ]) as never,
    }),
  );
  const start = body.querySelector("a");
  assert.ok(start, "the command leads into the scans");
  assert.ok(
    start.textContent?.includes(m.batch_review_initial({ count: 3 })),
    "the command counts the waiting images of the waiting initial scans",
  );
  assert.deepEqual(JSON.parse(start.getAttribute("data-params")!), {
    model: SEED_DETECTOR.id,
    batch: last,
  });
  assert.deepEqual(JSON.parse(start.getAttribute("data-search")!), {
    view: "image",
  });
  console.log("sweep review complete");
} finally {
  await unmount();
}
