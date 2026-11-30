import { expect, test } from "bun:test";

import { windowsTarget } from "./accelerator";

test("a hybrid laptop uses its RTX 4060 on either supported driver family", () => {
  for (const [driver, backend] of [
    [12080, "cu126"],
    [13000, "cu130"],
    [14000, "cu130"],
  ] as const) {
    expect(windowsTarget({ nvidia: true, driver, capability: 89 })).toEqual({
      backend,
    });
  }
});

test("CPU selection distinguishes absent hardware, an insufficient driver and an unsupported GPU", () => {
  expect(windowsTarget({ nvidia: false, driver: 0, capability: 0 })).toEqual({
    backend: "cpu",
  });
  for (const [driver, capability] of [
    [0, 0],
    [11080, 89],
    [12080, 120],
  ]) {
    expect(windowsTarget({ nvidia: true, driver, capability })).toEqual({
      backend: "cpu",
      limitation: "driver",
    });
  }
  expect(
    windowsTarget({ nvidia: true, driver: 12060, capability: 35 }),
  ).toEqual({ backend: "cpu", limitation: "unsupported" });
});
