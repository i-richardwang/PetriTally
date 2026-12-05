import fs from "node:fs";
import path from "node:path";

import { expect, test } from "bun:test";

import { inferenceAssignmentSchema } from "./assignments";

test("loads the shared YOLO assignment", () => {
  const fixture = path.resolve(
    import.meta.dir,
    "../../../../tests/fixtures/contracts/inference-assignment-yolo.json",
  );
  const assignment = inferenceAssignmentSchema.parse(
    JSON.parse(fs.readFileSync(fixture, "utf8")),
  );
  expect(assignment.manifest.artifact.kind).toBe("ultralytics");
  expect(assignment.image).toBe("d".repeat(64));
});
