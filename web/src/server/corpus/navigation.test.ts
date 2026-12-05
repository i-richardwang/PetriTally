import { expect, test } from "bun:test";

import { database } from "../infra/db/client";
import { observeSamples } from "../testing/corpus";
import { corpusNavigation } from "./navigation";

test("sample workbench steps through the selected tag and finds the next unconfirmed photo", async () => {
  const { version, tag, digests } = await observeSamples("navigation", [
    "nav-a",
    "nav-b",
    "nav-c",
  ]);
  const db = await database();
  const middle = await corpusNavigation(
    version.modelId,
    digests[1]!,
    { tag: tag.id },
    db,
  );
  expect(middle).toMatchObject({
    sample: { filename: "nav-b.jpg", tags: [tag.id] },
    steps: {
      previous: digests[0],
      next: digests[2],
      nextPending: digests[2],
      position: { index: 2, total: 3 },
    },
  });
  const filtered = await corpusNavigation(
    version.modelId,
    digests[1]!,
    { q: " NAV-B ", tag: tag.id, filter: "unreviewed" },
    db,
  );
  expect(filtered?.steps).toEqual({
    position: { index: 1, total: 1 },
    previous: undefined,
    next: undefined,
    nextPending: undefined,
  });
  expect(
    await corpusNavigation(version.modelId, "0".repeat(64), {}, db),
  ).toBeNull();
});
