import { describe, expect, test } from "bun:test";

import {
  applyDelta,
  conflictsWithPending,
  deltaFor,
  isCoverageComplete,
  permits,
  reclassifyOperation,
  type SemanticOp,
  scanCoverageAction,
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
