import { test } from "bun:test";

import { expectIsolatedRun } from "../../../test/isolated";

test("sample sources, row selection and multi-tag editing work in the same samples tab", () =>
  expectIsolatedRun(
    "test/sample-workflows.tsx",
    [],
    "Sample workflows passed",
  ));
