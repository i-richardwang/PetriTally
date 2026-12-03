/** Isolated DOM harness: the change-by-change review of an AI annotation batch. */
import assert from "node:assert/strict";

import { mock } from "bun:test";
import { act, createElement, type ReactNode } from "react";

import type { BatchView } from "../src/features/annotation/review-queue";
import { splitLabel } from "../src/features/datasets/labels";
import { m } from "../src/paraglide/messages";
import { body, browser, byRole, press, render, unmount, waitFor } from "./dom";

const updates: unknown[] = [],
  navigation: unknown[] = [],
  trials: unknown[] = [];
function Passthrough({ children }: { children?: ReactNode }) {
  return createElement("div", null, children);
}
const router = await import("@tanstack/react-router");
mock.module("@tanstack/react-router", () => ({
  ...router,
  useRouter: () => ({
    invalidate: async () => {},
    navigate: async (to: unknown) => navigation.push(to),
  }),
  useNavigate: () => (to: unknown) => navigation.push(to),
}));
mock.module("../src/ui/shell/Shell", () => ({
  ShellActions: Passthrough,
  ShellInspectorToggle: Passthrough,
  ShellTrail: ({ status }: { status?: ReactNode }) =>
    createElement("div", null, status),
  useInspectorFold: () => ({ collapsed: false, onCollapsedChange: () => {} }),
}));
mock.module("../src/functions/training", () => ({
  createTrainingRun: async (request: unknown) => {
    trials.push(request);
    return { id: "run", modelId: "m" };
  },
}));
mock.module("../src/functions/changesets", () => ({
  getSpotCrop: async () => ({ before: "YmVmb3Jl", after: "YWZ0ZXI=" }),
  updateChangeset: async (request: unknown) => {
    updates.push(request);
  },
}));
const { ChangesetReview } =
  await import("../src/features/annotation/ChangesetReview");
const { ModalHost } = await import("../src/ui/kit/Modal");

const box = (id: string, name = "seed") => ({
  id,
  class: name,
  bbox: { x: 1, y: 2, width: 3, height: 4 },
});
const digestI = "a".repeat(64),
  digestJ = "b".repeat(64);
const batch = {
  id: "s",
  title: "Calibration",
  modelId: "m",
  actor: "agent",
  instructionsHash: "hash",
  frozen: true,
  createdAt: new Date(),
};
const op = (
  id: string,
  imageId: string,
  change: BatchView["detail"]["ops"][number]["op"],
  delta: { before: ReturnType<typeof box>[]; after: ReturnType<typeof box>[] },
  extra: Partial<BatchView["detail"]["ops"][number]> = {},
) => ({
  id,
  position: 1,
  op: change,
  imageId,
  changesetId: "s",
  delta,
  status: "pending" as const,
  conflict: null,
  decidedBy: null,
  ...extra,
});
const image = (imageId: string, filename: string) => ({
  imageId,
  filename,
  changesetId: "s",
  baseRevisionId: "c1c1c1c1-0000-4000-8000-000000000000",
  fullScan: false,
  complete: true,
  revisionId: "c1c1c1c1-0000-4000-8000-000000000000",
  coverageFromThisBatch: false,
});
const view = {
  model: {
    schemaVersion: 1,
    id: "m",
    name: "Seeds",
    task: "object_detection",
    classes: ["seed", "dead"],
    countedClasses: ["seed", "dead"],
    area: "dish",
    annotation: { instructions: "" },
  },
  summary: {
    ...batch,
    createdAt: batch.createdAt.toISOString(),
    images: 2,
    valImages: 1,
    initial: false,
    unconfirmedScans: 0,
    waitingImages: 1,
    filename: "dish-1.jpg",
    ops: 5,
    pending: 4,
    pendingCheck: 3,
    applied: 1,
    rejected: 0,
    reverted: 0,
  },
  view: "changes",
  image: null,
  detail: {
    batch,
    receipts: [],
    images: [image(digestI, "dish-1.jpg"), image(digestJ, "dish-2.jpg")],
    cells: [],
    memberships: [
      {
        imageId: digestI,
        datasetId: "d",
        name: "Bench",
        split: "train",
        filename: "dish-1.jpg",
      },
      {
        imageId: digestJ,
        datasetId: "d",
        name: "Bench",
        split: "val",
        filename: "dish-2.jpg",
      },
    ],
    ops: [
      op(
        "add",
        digestI,
        { type: "add", box: box("n") },
        {
          before: [],
          after: [box("n")],
        },
      ),
      op(
        "class",
        digestJ,
        { type: "update", boxId: "u", class: "dead", uncertain: true },
        { before: [box("u")], after: [box("u", "dead")] },
      ),
      op(
        "flag",
        digestJ,
        { type: "flag", point: { x: 8, y: 8 }, reason: "Is this a seed?" },
        { before: [], after: [] },
      ),
      op(
        "late",
        digestJ,
        { type: "remove", boxId: "r" },
        { before: [box("r")], after: [] },
        { conflict: "later-edit" },
      ),
      op(
        "done",
        digestI,
        { type: "add", box: box("k") },
        { before: [], after: [box("k")] },
        { status: "applied" },
      ),
    ],
  },
} as unknown as BatchView;

/** The button whose text starts with `text`, as one followed by its key. */
const command = (text: string) =>
  Array.from(body.querySelectorAll("button")).find((element) =>
    element.textContent?.startsWith(text),
  );
const radio = (text: string) =>
  Array.from(body.querySelectorAll("button[aria-pressed]")).find((element) =>
    element.textContent?.startsWith(text),
  );
const says = (text: string) => body.textContent?.includes(text) ?? false;
const images = () => Array.from(body.querySelectorAll("img"));
const key = (type: "keydown" | "keyup", value: string) =>
  act(async () => {
    const target = browser.document.activeElement ?? browser.document;
    target.dispatchEvent(
      new browser.KeyboardEvent(type, { key: value, bubbles: true }),
    );
  });
const tap = (value: string) => key("keydown", value);
/** Clicks a control the way a mouse does, leaving focus on it. */
const click = async (element: unknown) => {
  assert.ok(element, "the control to click exists");
  await act(async () => (element as unknown as HTMLElement).focus());
  await press(element as never);
};
/** A decision at the foot of the stage, named by its text before its key. */
const decision = (text: string) =>
  Array.from(body.querySelectorAll("footer button")).find((element) =>
    element.textContent?.startsWith(text),
  );
const last = () => updates.at(-1);

try {
  await render(
    createElement(
      "div",
      null,
      createElement(ChangesetReview, { view, title: "Calibration" }),
      createElement(ModalHost),
    ),
  );
  await waitFor(() => images().length === 2, "both crops");

  assert.ok(says("dish-2.jpg"), "images read by their filenames");
  assert.ok(!says("aaaaaaaa") && !says("bbbbbbbb"), "no digests on the page");
  assert.ok(says(splitLabel("val")), "a validation image is marked");
  assert.ok(
    says(m.batch_validation_images({ count: 1 })),
    "the queue's head counts the batch's validation images",
  );
  assert.ok(radio(m.batch_tab_check({ count: 3 })), "three to check");
  assert.ok(radio(m.batch_tab_certain({ count: 1 })));
  assert.ok(radio(m.batch_tab_done({ count: 1 })));
  assert.equal(
    radio(m.batch_tab_check({ count: 3 }))?.getAttribute("aria-pressed"),
    "true",
  );

  assert.deepEqual(
    images().map((img) => img.alt),
    [m.batch_before(), m.batch_after()],
    "side by side is the default comparison",
  );
  assert.ok(
    says(m.batch_update_class()),
    "the change is named by what it does",
  );

  // Blinking: one frame, Space shows the place before the change.
  await click(radio(m.batch_compare_blink()));
  assert.equal(images().length, 1);
  assert.ok(images()[0]!.src.endsWith("YWZ0ZXI="));
  await key("keydown", " ");
  assert.ok(images()[0]!.src.endsWith("YmVmb3Jl"), "Space shows before");
  await key("keyup", " ");
  assert.ok(images()[0]!.src.endsWith("YWZ0ZXI="));
  await click(radio(m.batch_compare_side()));
  assert.equal(images().length, 2);

  // Keys still work after a click left focus on a button, and act once.
  await click(command(m.batch_update_class()));
  assert.ok(browser.document.activeElement?.tagName === "BUTTON");
  await tap("2");
  assert.deepEqual(last(), {
    data: { id: "s", kind: "apply", ids: ["class"], reclassify: "dead" },
  });
  await waitFor(() => says("Is this a seed?"), "moved on to the next change");
  const decided = updates.length;
  await tap("Enter");
  assert.equal(updates.length, decided, "a location flag cannot be accepted");
  assert.ok(!decision(m.batch_accept()));
  await click(decision(m.batch_dismiss_flag()));
  assert.deepEqual(last(), {
    data: { id: "s", kind: "reject", ids: ["flag"], reclassify: undefined },
  });

  // A conflicted change explains itself and can only be rejected.
  await waitFor(() => says(m.batch_conflict_later()), "the conflict");
  assert.ok(says(m.batch_conflict_title()));
  assert.ok(!decision(m.batch_accept()));
  await tap("ArrowUp");
  await waitFor(() => says("Is this a seed?"), "ArrowUp steps back");
  await tap("ArrowUp");
  await waitFor(() => decision(m.batch_accept()), "back to the class change");
  await click(decision(m.batch_accept()));
  assert.equal(
    updates.filter((u) => JSON.stringify(u) === JSON.stringify(last())).length,
    1,
  );
  assert.deepEqual(last(), {
    data: { id: "s", kind: "apply", ids: ["class"], reclassify: undefined },
  });
  await tap("o");
  assert.deepEqual(
    navigation.at(-1),
    {
      to: "/datasets/$dataset/$digest",
      params: { dataset: "d", digest: digestJ },
      search: { fromBatch: batch.id },
    },
    "the image opens naming the batch, to lead back to its review",
  );

  // Typing in a field keeps the keys.
  const field = browser.document.createElement("input");
  body.appendChild(field);
  await act(async () => field.focus());
  const typed = updates.length;
  await tap("Enter");
  await tap("Backspace");
  assert.equal(updates.length, typed, "keys typed in a field stay there");
  field.remove();

  // High-confidence suggestions, one image at a time or all at once.
  await click(radio(m.batch_tab_certain({ count: 1 })));
  await waitFor(() => says(m.batch_add()), "the add");
  await click(command(m.batch_accept_image({ count: 1 })));
  assert.deepEqual(last(), {
    data: { id: "s", kind: "apply", ids: ["add"] },
  });
  await click(command(m.batch_accept_certain({ count: 1 })));
  await waitFor(
    () => says(m.batch_accept_certain_title({ count: 1 })),
    "accept-all asks first",
  );
  await click(
    await waitFor(
      () => byRole("dialog").length > 0 && command(m.batch_accept()),
      "accept-all dialog",
    ),
  );
  await waitFor(
    () => JSON.stringify(last()).includes('"ids":["add"]'),
    "accept-all sent",
  );

  // Decided: an accepted change is undone with Backspace.
  await click(radio(m.batch_tab_done({ count: 1 })));
  await waitFor(() => decision(m.batch_revert_one()), "decided change");
  assert.ok(says(m.batch_applied()));
  await tap("Backspace");
  assert.deepEqual(last(), {
    data: { id: "s", kind: "revert", ids: ["done"], reclassify: undefined },
  });

  // A trial run, starting from the training subset of the only dataset.
  await click(command(m.batch_trial()));
  await waitFor(() => says(m.batch_trial_description()), "trial dialog");
  assert.ok(says(m.batch_trial_train()));
  assert.ok(says("Bench"));
  await click(command(m.batch_trial_start()));
  await waitFor(() => trials.length === 1, "trial started");
  assert.deepEqual(trials[0], {
    data: {
      dataset: "d",
      presetId: (await import("../src/domain/training/recipes"))
        .DEFAULT_TRAINING_PRESET_ID,
      overrides: {},
      targetWorkerId: null,
      overlay: {
        changesetId: "s",
        split: "train",
        opIds: ["add", "class", "flag", "done"],
      },
    },
  });
  // The batch menu starts with its own commands, not with a separator.
  await press(
    body.querySelector(
      `[aria-label="${m.item_actions({ name: "Calibration" })}"]`,
    ),
  );
  const menu = await waitFor(
    () => body.querySelector('[role="menu"]'),
    "batch menu",
  );
  assert.equal(
    menu.querySelector('[role="menuitem"], [role="separator"]')?.textContent,
    m.batch_revert_all(),
  );
  console.log("spot review complete");
} finally {
  await unmount();
}
