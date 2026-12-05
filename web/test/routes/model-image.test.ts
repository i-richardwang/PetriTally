import { expect, test } from "bun:test";
import type { z } from "zod";

import { Route as ModelImageRoute } from "../../src/routes/_workbench/models.$model_.images.$digest";
import { expectNotFound, type RouteLoader } from "./loader";

test("an existing detection link and a pending review queue link still parse", () => {
  const search = ModelImageRoute.options.validateSearch as z.ZodType<{
    show?: "review" | "detection";
    queue?: "pending";
  }>;
  expect(search.parse({ show: "detection" })).toEqual({ show: "detection" });
  expect(search.parse({ queue: "pending" })).toEqual({ queue: "pending" });
  expect(search.parse({ show: "original" })).toEqual({ show: undefined });
  expect(search.parse({})).toEqual({});
});

test("the dataset image page rejects a malformed digest as not found", async () => {
  await expectNotFound(ModelImageRoute.options.loader as RouteLoader, {
    model: "seed-set",
    digest: "not-a-digest",
  });
});
