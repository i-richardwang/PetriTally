import { test } from "bun:test";

import { expectIsolatedRun } from "../../../test/isolated";

test("model review reports bulk outcomes and training history lists each run once", () =>
  expectIsolatedRun("test/model-workflows.tsx", [], "Model workflows passed"));
