import { snapshot } from "../infra/db/client";
import { pendingImageDigests } from "./changeset-queries";
import { adoptClearImageSuggestions } from "./image-decisions";

export async function adoptClearSuggestions(modelId: string, actor: string) {
  const queue = await snapshot((db) => pendingImageDigests(modelId, db));
  const counts = { accepted: 0, skipped: 0 };
  for (const digest of queue) {
    const { accepted, skipped } = await adoptClearImageSuggestions(
      { modelId, digest },
      actor,
    );
    counts.accepted += accepted;
    counts.skipped += skipped;
  }
  return counts;
}
