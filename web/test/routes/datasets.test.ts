import { expect, test } from "bun:test";
import type { z } from "zod";

import { Route as DatasetImageRoute } from "../../src/routes/_workbench/datasets.$dataset.$digest";
import { expectNotFound, type RouteLoader } from "./loader";

test("an existing detection link and a pending review queue link still parse", () => {
  const search = DatasetImageRoute.options.validateSearch as z.ZodType<{
    show?: "review" | "detection";
    pendingAi?: boolean;
  }>;
  expect(search.parse({ show: "detection" })).toEqual({ show: "detection" });
  expect(search.parse({ pendingAi: true })).toEqual({ pendingAi: true });
  expect(search.parse({ show: "original" })).toEqual({ show: undefined });
  expect(search.parse({})).toEqual({ show: undefined });
});

test("the dataset image page rejects a malformed digest as not found", async () => {
  await expectNotFound(DatasetImageRoute.options.loader as RouteLoader, {
    dataset: "seed-set",
    digest: "not-a-digest",
  });
});
