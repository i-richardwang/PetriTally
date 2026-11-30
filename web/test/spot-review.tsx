import assert from "node:assert/strict";

import { mock, spyOn } from "bun:test";

import type { getChangesets } from "../src/functions/changesets";
import { m } from "../src/paraglide/messages";
import {
  body,
  button,
  byRole,
  press,
  pressKey,
  render,
  unmount,
  waitFor,
} from "./dom";

const updates: unknown[] = [],
  navigation: unknown[] = [];
const router = await import("@tanstack/react-router");
mock.module("@tanstack/react-router", () => ({
  ...router,
  useRouter: () => ({ invalidate: async () => {} }),
  useNavigate: () => (to: unknown) => navigation.push(to),
}));
mock.module("../src/functions/training", () => ({
  createTrainingRun: async () => {},
}));
mock.module("../src/functions/changesets", () => ({
  createAnnotationGrant: async () => {},
  removeAnnotationGrant: async () => {},
  getSpotCrop: async () => ({
    id: "o",
    before: "YmVmb3Jl",
    after: "YWZ0ZXI=",
    anchor: null,
  }),
  updateChangeset: async (a: unknown) => {
    updates.push(a);
  },
}));
const { ChangesetReview } =
  await import("../src/features/annotation/ChangesetReview");
const box = {
  id: "b",
  class: "seed",
  bbox: { x: 1, y: 2, width: 3, height: 4 },
};
const batch = {
  id: "s",
  title: "Calibration",
  modelId: "m",
  actor: "agent",
  instructionsHash: "hash",
  frozen: true,
  createdAt: new Date(),
};
const data: Awaited<ReturnType<typeof getChangesets>> = {
  list: [batch],
  classes: ["seed", "dead"],
  grants: [],
  detail: {
    batch,
    receipts: [],
    images: [
      {
        imageId: "i",
        changesetId: "s",
        baseRevisionId: null,
        fullScan: false,
        complete: false,
        revisionId: null,
        coverageFromThisBatch: false,
      },
    ],
    cells: [],
    ops: [
      {
        id: "o",
        position: 1,
        op: { type: "add", box },
        imageId: "i",
        changesetId: "s",
        delta: { before: [], after: [box] },
        status: "pending",
        conflict: null,
        decidedBy: null,
      },
    ],
    memberships: [
      { imageId: "i", datasetId: "d", name: "test", split: "train" },
    ],
  },
};
try {
  const listeners = spyOn(window, "addEventListener");
  const keyups = () =>
    listeners.mock.calls.filter(([type]) => type === "keyup").length;
  await render(<ChangesetReview data={data} select={() => {}} />);
  const img = await waitFor(() => body.querySelector("img"), "crop loaded");
  assert.ok(img.src.endsWith("YWZ0ZXI="));
  const mountedListeners = keyups();
  await pressKey(" ");
  assert.equal(
    keyups(),
    mountedListeners,
    "blinking does not reattach the Spot key listeners",
  );
  listeners.mockRestore();
  assert.ok(img.src.endsWith("YmVmb3Jl"));
  await pressKey("2");
  await pressKey("Enter");
  await pressKey("Backspace");
  await pressKey("o");
  assert.deepEqual(
    updates,
    [
      {
        kind: "apply",
        reclassify: "dead",
        scope: { datasetId: "d", split: null },
      },
      {
        kind: "apply",
        reclassify: undefined,
        scope: { datasetId: "d", split: null },
      },
      { kind: "reject", reclassify: undefined },
    ].map((d) => ({ data: { id: "s", ids: ["o"], ...d } })),
  );
  assert.equal(navigation.length, 1);

  const detail = data.detail!,
    base = detail.ops[0]!;
  const namedGrant = {
    id: "g",
    modelId: "m",
    datasetId: "outside-batch-uuid",
    datasetName: "Reference collection",
    actor: "reviewer",
    active: true,
    instructionsHash: "hash",
    split: null,
    allowed: ["add" as const],
    remaining: 1,
    maxOps: 2,
    createdAt: new Date(),
  };
  const mixed = {
    ...data,
    grants: [namedGrant],
    detail: {
      ...detail,
      images: ["i", "j", "experiment"].map((imageId) => ({
        ...detail.images[0]!,
        imageId,
      })),
      memberships: [
        ...detail.memberships,
        {
          imageId: "i",
          datasetId: "other",
          name: "Other dataset",
          split: "train" as const,
        },
        {
          imageId: "j",
          datasetId: "other",
          name: "Other dataset",
          split: "val" as const,
        },
      ],
      ops: [
        base,
        { ...base, id: "outside", imageId: "j" },
        { ...base, id: "standalone", imageId: "experiment" },
      ],
    },
  };
  await render(<ChangesetReview key="mixed" data={mixed} select={() => {}} />);
  const chooseDataset = async (name: string) => {
    await press(body.querySelector(`[aria-label="${m.batch_dataset()}"]`));
    await press(
      await waitFor(
        () => byRole("option").find((o) => o.textContent === name),
        "dataset option",
      ),
    );
  };
  assert.ok(button(`${m.batch_add()} · experime`));
  await chooseDataset("Other dataset");
  assert.ok(button(m.batch_switch_whole_model()));
  assert.ok(body.textContent.includes(`test (${m.image_split_train()})`));
  assert.ok(!button(`${m.batch_add()} · i`));
  assert.ok(!button(`${m.batch_add()} · experime`));
  assert.ok(button(`${m.batch_add()} · j`));
  assert.ok(body.textContent.includes("Reference collection"));
  assert.ok(!body.textContent.includes("outside-batch-uuid"));
  await press(button(m.batch_apply({ count: "1" })));
  assert.deepEqual(updates.at(-1), {
    data: {
      id: "s",
      kind: "apply",
      ids: ["outside"],
      reclassify: undefined,
      scope: { datasetId: "other", split: null },
    },
  });
  const statuses = ["applied", "rejected", "reverted"] as const;
  const allStates = {
    ...data,
    detail: {
      ...detail,
      memberships: [],
      ops: [
        {
          ...base,
          id: "flag",
          op: { type: "flag" as const, point: { x: 8, y: 8 } },
          delta: { before: [], after: [] },
        },
        ...statuses.map((status) => ({
          ...base,
          id: status,
          imageId: status,
          status,
        })),
      ],
    },
  };
  await render(
    <ChangesetReview key="all-states" data={allStates} select={() => {}} />,
  );
  await waitFor(() => body.querySelector("img"), "flag crop");
  const prior = updates.length;
  assert.ok(!button(m.batch_accept()));
  assert.ok(button(m.batch_dismiss_flag()));
  assert.ok(button(m.batch_apply({ count: "0" }))?.disabled);
  await pressKey("Enter");
  await pressKey("1");
  assert.equal(updates.length, prior);
  await pressKey("o");
  assert.equal(navigation.length, 2);
  await press(button(m.batch_dismiss_flag()));
  assert.deepEqual(updates.at(-1), {
    data: { id: "s", kind: "reject", ids: ["flag"], reclassify: undefined },
  });
  for (const status of statuses) {
    await press(button(`${m.batch_add()} · ${status}`));
    await waitFor(() => body.querySelector("img"), "historical crop");
    assert.ok(!button(m.batch_accept()));
    assert.ok(!button(m.batch_reject()));
    const revert = button(m.batch_revert_one());
    assert.equal(!!revert, status === "applied");
    if (revert) {
      await press(revert);
      assert.deepEqual(updates.at(-1), {
        data: {
          id: "s",
          kind: "revert",
          ids: ["applied"],
          reclassify: undefined,
        },
      });
    }
  }
  const image = {
    ...detail.images[0]!,
    fullScan: true,
    complete: true,
    coverageFromThisBatch: true,
  };
  const scan = {
    ...data,
    detail: {
      ...detail,
      ops: [],
      images: [
        image,
        {
          ...image,
          imageId: "other",
          complete: false,
          coverageFromThisBatch: false,
        },
      ],
      memberships: [],
    },
  };
  await render(<ChangesetReview key="scan" data={scan} select={() => {}} />);
  assert.equal(button(m.batch_confirm_scan())?.disabled, false);
  assert.equal(button(m.batch_undo_scan())?.disabled, false);
  scan.detail.images = [{ ...image, coverageFromThisBatch: false }];
  await render(
    <ChangesetReview key="verified-scan" data={scan} select={() => {}} />,
  );
  assert.ok(!button(m.batch_undo_scan()));
  assert.ok(!button(m.batch_confirm_scan()));
  console.log("spot review complete");
} finally {
  await unmount();
}
