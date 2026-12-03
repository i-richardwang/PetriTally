import { expect, test } from "bun:test";

import { type ObservedEpoch, observedEpochSchema } from "./history";
import { bestEpoch } from "./metrics";

function epoch(epoch: number, fitness: number): ObservedEpoch {
  return {
    epoch,
    recordedAt: "2026-08-28T00:00:00.000Z",
    train: { box: 1, classification: 1, regression: 1 },
    val: { box: 1, classification: 1, regression: 1 },
    precision: 0.5,
    recall: 0.5,
    map50: 0.5,
    map50To95: 0.25,
    fitness,
    learningRate: 0.001,
  };
}

test("best epoch follows Ultralytics fitness and keeps the first tie", () => {
  const first = epoch(1, 0.4);
  expect(bestEpoch([])).toBeNull();
  expect(bestEpoch([first, epoch(2, 0.8), epoch(3, 0.8)])?.epoch).toBe(2);
});

test("missing scores leave the best epoch unknown", () => {
  expect(bestEpoch([{ epoch: 1, map50: 0.9 }])).toBeNull();
  expect(bestEpoch([{ epoch: 1 }, { epoch: 2, fitness: 0 }])?.epoch).toBe(2);
});

test("a stored timestamp does not count as an epoch measurement", () => {
  const row = { epoch: 1, recordedAt: "2026-08-28T00:00:00.000Z" };
  expect(observedEpochSchema.safeParse(row).success).toBe(false);
  expect(
    observedEpochSchema.safeParse({ ...row, fitness: undefined }).success,
  ).toBe(false);
  expect(observedEpochSchema.safeParse({ ...row, train: {} }).success).toBe(
    false,
  );
  expect(
    observedEpochSchema.safeParse({ ...row, train: { box: 0 } }).success,
  ).toBe(true);
});
