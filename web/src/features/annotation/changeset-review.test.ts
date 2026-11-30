import { test } from "bun:test";

import { expectIsolatedRun } from "../../../test/isolated";

test("spot review blinks the evidence, preserves native controls and sends per-op keyboard decisions", () =>
  expectIsolatedRun("test/spot-review.tsx", [], "spot review complete"));
