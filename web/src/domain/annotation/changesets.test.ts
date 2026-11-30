import { describe, expect, test } from "bun:test";

import {
  applyDelta,
  classifyImageScope,
  conflictsWithPending,
  deltaFor,
  diffSweep,
  isCoverageComplete,
  permits,
  reclassifyOperation,
  type SemanticOp,
  scanCoverageAction,
  scopeSchema,
  semanticOpSchema,
} from "./changesets";

const a = { id: "a", class: "dead", bbox: { x: 4, y: 2, width: 3, height: 5 } },
  b = { ...a, id: "b", class: "empty" };
describe("semantic operations", () => {
  test("merge keeps the selected class and fails as a unit if either source changed", () => {
    const delta = deltaFor(
      { type: "merge", sourceBoxIds: ["a", "b"], kept: b },
      [a, b],
    );
    expect(applyDelta([a, b], delta)).toEqual({ instances: [b] });
    expect(applyDelta([a, { ...b, class: "live" }], delta)).toEqual({
      conflict: "source-changed",
    });
  });
  test("split checks every destination before removing the source", () => {
    const other = { ...b, id: "other", bbox: { ...b.bbox, x: 30 } };
    const delta = deltaFor(
      { type: "split", sourceBoxId: a.id, boxes: [a, other] },
      [a],
    );
    expect(applyDelta([a, { ...other, id: "human" }], delta)).toEqual({
      conflict: "site-occupied",
    });
    expect(applyDelta([a], delta)).toEqual({ instances: [a, other] });
  });
  test("anchors are exclusive, sources distinct, and class permission cannot move a box", () => {
    expect(
      semanticOpSchema.safeParse({
        type: "flag",
        point: { x: 20, y: 2 },
        boxId: "a",
      }).success,
    ).toBe(false);
    expect(
      semanticOpSchema.safeParse({
        type: "merge",
        sourceBoxIds: ["a", "a"],
        kept: a,
      }).success,
    ).toBe(false);
    expect(
      permits(["update-class"], {
        type: "update",
        boxId: "a",
        class: "live",
        bbox: a.bbox,
      }),
    ).toBe(false);
    expect(permits(["add"], { type: "add", box: b, uncertain: true })).toBe(
      false,
    );
    expect(permits(["add"], { type: "flag", roi: a.bbox })).toBe(false);
  });
});

test("coverage requires resolution of every operation on an incomplete image", () => {
  for (const base of [false, true])
    for (const fullScan of [false, true]) {
      expect(isCoverageComplete(base, fullScan, [])).toBe(base || fullScan);
      for (const type of [
        "add",
        "update",
        "merge",
        "remove",
        "split",
        "flag",
      ] as const) {
        for (const selected of [false, true]) {
          const ids = new Set(selected ? ["target"] : []);
          const resolved = {
            id: "other",
            op: { type },
            status: "rejected" as const,
          };
          for (const [status, eligible] of [
            ["applied", true],
            ["rejected", true],
            ["reverted", false],
            ["pending", selected && type !== "flag"],
          ] as const) {
            expect(
              isCoverageComplete(
                base,
                fullScan,
                [resolved, { id: "target", op: { type }, status }],
                ids,
              ),
            ).toBe(base || (fullScan && eligible));
          }
        }
      }
    }
});

test("a spot reclassification changes the class while retaining the original edit", () => {
  expect(reclassifyOperation({ type: "flag", boxId: a.id }, "live")).toEqual({
    type: "update",
    boxId: a.id,
    class: "live",
  });
  const moved = {
    type: "update",
    boxId: a.id,
    bbox: b.bbox,
    reason: "adjust extent",
  } as const;
  expect(reclassifyOperation(moved, "live")).toEqual({
    ...moved,
    class: "live",
  });
  const merge: SemanticOp = {
    type: "merge",
    kept: a,
    sourceBoxIds: [a.id, b.id],
  };
  expect(reclassifyOperation(merge, "live")).toEqual({
    ...merge,
    kept: { ...a, class: "live" },
  });
  expect(() =>
    reclassifyOperation({ type: "flag", point: { x: 1, y: 1 } }, "live"),
  ).toThrow();
});

test("coverage-only decisions require an unchanged empty scan or completion owned by the batch", () => {
  const empty = {
    fullScan: true,
    complete: false,
    revisionId: null,
    baseRevisionId: null,
    coverageFromThisBatch: false,
  };
  const owned = { ...empty, complete: true, coverageFromThisBatch: true };
  const rejected = {
    id: "false-positive",
    op: { type: "add" },
    status: "rejected",
  } as const;
  expect(scanCoverageAction(empty, [])).toBe("apply");
  expect(scanCoverageAction({ ...empty, revisionId: "newer" }, [])).toBeNull();
  expect(scanCoverageAction({ ...empty, fullScan: false }, [])).toBeNull();
  expect(scanCoverageAction(owned, [rejected])).toBe("revert");
  expect(
    scanCoverageAction({ ...owned, coverageFromThisBatch: false }, [rejected]),
  ).toBeNull();
  expect(
    scanCoverageAction(owned, [{ ...rejected, status: "applied" }]),
  ).toBeNull();
});

test("a pending omission flag blocks automatic changes at its point or ROI", () => {
  const delta = deltaFor({ type: "add", box: a }, []);
  for (const op of [
    { type: "flag", point: { x: 5, y: 3 } },
    { type: "flag", roi: a.bbox },
    { type: "add", box: { ...a, id: "another" } },
  ] satisfies SemanticOp[]) {
    expect(conflictsWithPending(delta, { op, delta: deltaFor(op, []) })).toBe(
      true,
    );
  }
  const outside: SemanticOp = { type: "flag", point: { x: 100, y: 100 } };
  expect(
    conflictsWithPending(delta, { op: outside, delta: deltaFor(outside, []) }),
  ).toBe(false);
});

test("a sweep reserves exact IDs and greedily reuses the boxes with the strongest overlap", () => {
  const site = (id: string, x: number) => ({
    ...a,
    id,
    bbox: { x, y: 0, width: 10, height: 4 },
  });
  const base = [
    site("kept", 0),
    site("left", 2),
    site("right", 4),
    site("gone", 30),
  ];
  const extra = site("new", 50);
  expect(
    diffSweep(
      base,
      [
        site("weak", 3),
        site("strong", 2),
        { ...site("kept", 0), class: "live" },
        extra,
      ],
      ["strong", "weak", "new"],
    ),
  ).toEqual([
    {
      type: "update",
      boxId: "right",
      bbox: site("weak", 3).bbox,
      uncertain: true,
    },
    { type: "flag", boxId: "left", reason: "Uncertain sweep reading" },
    { type: "update", boxId: "kept", class: "live" },
    { type: "add", box: extra, uncertain: true },
    { type: "remove", boxId: "gone" },
  ]);
  expect(diffSweep([a], [a], [])).toEqual([]);
  expect(diffSweep([], [a, b], ["b"])).toEqual([
    { type: "add", box: a },
    { type: "add", box: b, uncertain: true },
  ]);
});

test("scope isolation requires every image membership to match", () => {
  const train = { datasetId: crypto.randomUUID(), split: "train" as const };
  const val = { ...train, split: "val" as const };
  expect(classifyImageScope([], train)).toBe("outside");
  expect(classifyImageScope([val], train)).toBe("outside");
  expect(classifyImageScope([train], train)).toBe("exclusive");
  expect(classifyImageScope([train, val], train)).toBe("shared");
  expect(classifyImageScope([train, val], { ...train, split: null })).toBe(
    "exclusive",
  );
  expect(classifyImageScope([], { datasetId: null, split: null })).toBe(
    "exclusive",
  );
  expect(
    scopeSchema.safeParse({ datasetId: null, split: "train" }).success,
  ).toBe(false);
});

test("protected splits check sibling geometry while all writes require unique IDs", () => {
  const delta = { before: [a], after: [b, a] };
  expect(applyDelta([a], delta)).toEqual({ conflict: "site-occupied" });
  expect(applyDelta([a], delta, "human")).toEqual({ instances: [b, a] });
  for (const mode of ["protected", "human"] as const)
    expect(applyDelta([a], { before: [a], after: [a, a] }, mode)).toEqual({
      conflict: "id-occupied",
    });
});

test("a redraw keeps a plausible replacement atomic and leaves grazing neighbors independent", () => {
  const old = { ...a, bbox: { x: 0, y: 0, width: 10, height: 10 } };
  for (const bbox of [
    { x: 1, y: 1, width: 3, height: 3 }, // contained, below the IoU threshold
    { ...old.bbox, x: 6 }, // IoU 0.25, smaller-area overlap 0.4
  ]) {
    const fresh = { ...b, bbox };
    expect(diffSweep([old], [fresh], [])).toEqual([
      { type: "update", boxId: old.id, class: b.class, bbox, uncertain: true },
    ]);
  }
  const neighbor = { ...old, id: "neighbor", bbox: { ...old.bbox, x: 9 } };
  expect(diffSweep([old], [neighbor], [])).toEqual([
    { type: "add", box: neighbor },
    { type: "remove", boxId: old.id },
  ]);
});

test("protected adoption checks moved source IDs while permitting class edits in place", () => {
  const moved = { ...a, bbox: { ...b.bbox, x: 20 } };
  const neighbor = { ...b, bbox: moved.bbox };
  for (const after of [[moved], [moved, { ...a, id: "sibling" }]]) {
    const delta = { before: [a], after };
    expect(applyDelta([a, neighbor], delta)).toEqual({
      conflict: "site-occupied",
    });
    expect(applyDelta([a, neighbor], delta, "human")).toEqual({
      instances: [neighbor, ...after],
    });
  }
  const reclassified = { ...a, class: "live" };
  expect(applyDelta([a, b], { before: [a], after: [reclassified] })).toEqual({
    instances: [b, reclassified],
  });
});

test("ambiguous matches break equal IoU ties by containment and then stable IDs", () => {
  const next = { ...a, id: "new", bbox: { x: 0, y: 0, width: 10, height: 10 } };
  const shifted = { ...next, id: "a", bbox: { ...next.bbox, x: 6 } };
  const small = {
    ...next,
    id: "b",
    bbox: { ...next.bbox, width: 5, height: 5 },
  };
  const twin = { ...small, id: "c" };
  for (const base of [
    [shifted, small, twin],
    [twin, small, shifted],
  ]) {
    expect(diffSweep(base, [next], [])[0]).toEqual({
      type: "update",
      boxId: small.id,
      bbox: next.bbox,
      uncertain: true,
    });
  }
});
