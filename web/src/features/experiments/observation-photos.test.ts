import { test } from "bun:test";

import { expectIsolatedRun } from "../../../test/isolated";

test("observation forms cannot submit an inbox photo still being checked", () =>
  expectIsolatedRun(
    "test/observation-photos.tsx",
    [],
    "inbox submission is gated",
  ));
