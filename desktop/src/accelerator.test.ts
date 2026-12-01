import { expect, test } from "bun:test";

import { windowsTarget } from "./accelerator";

test("a hybrid laptop uses its RTX 4060 on either supported driver family", () => {
  for (const [driver, backend] of [
    [12080, "cu126"],
    [13000, "cu130"],
    [14000, "cu130"],
  ] as const) {
    expect(windowsTarget({ nvidia: true, driver, capabilities: [89] })).toEqual(
      {
        backend,
      },
    );
  }
});

test("CPU selection distinguishes absent hardware, an insufficient driver and an unsupported GPU", () => {
  expect(windowsTarget({ nvidia: false, driver: 0, capabilities: [] })).toEqual(
    {
      backend: "cpu",
    },
  );
  for (const [driver, capability] of [
    [0, 0],
    [11080, 89],
    [12080, 120],
  ]) {
    expect(
      windowsTarget({
        nvidia: true,
        driver,
        capabilities: capability ? [capability] : [],
      }),
    ).toEqual({
      backend: "cpu",
      limitation: "driver",
    });
  }
  expect(
    windowsTarget({ nvidia: true, driver: 12060, capabilities: [35] }),
  ).toEqual({ backend: "cpu", limitation: "unsupported" });
});

test.each([
  { capabilities: [120, 89], driver: 12080, target: { backend: "cu126" } },
  { capabilities: [61, 89], driver: 13000, target: { backend: "cu130" } },
  { capabilities: [61], driver: 13000, target: { backend: "cu126" } },
  {
    capabilities: [35],
    driver: 11080,
    target: { backend: "cpu", limitation: "unsupported" },
  },
  {
    capabilities: [110],
    driver: 13000,
    target: { backend: "cpu", limitation: "unsupported" },
  },
])(
  "selects a Windows wheel for $capabilities with driver $driver",
  ({ capabilities, driver, target }) => {
    expect(windowsTarget({ nvidia: true, driver, capabilities })).toEqual(
      target,
    );
  },
);
