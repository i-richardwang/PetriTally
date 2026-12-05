import { z } from "zod";

import type { SampleOverview } from "./read-model";

export const sampleFiltersSchema = z.object({
  split: z.enum(["train", "val"]).optional().catch(undefined),
  filter: z
    .enum(["reviewed", "unreviewed", "pendingAi"])
    .optional()
    .catch(undefined),
  tag: z.uuid().optional().catch(undefined),
  q: z.string().optional().catch(undefined),
});
export type SampleFilters = z.infer<typeof sampleFiltersSchema>;

export function matchesSample(
  sample: Pick<
    SampleOverview,
    "filename" | "split" | "state" | "hasPendingAi" | "tags"
  >,
  { split, tag, ...search }: SampleFilters,
) {
  return (
    (!split || sample.split === split) &&
    (!tag || sample.tags.includes(tag)) &&
    matchesSampleReview(
      sample.filename,
      sample.state === "reviewed",
      sample.hasPendingAi,
      search,
    )
  );
}

export function matchesSampleReview(
  filename: string,
  reviewed: boolean,
  pending: boolean,
  { q, filter }: SampleFilters,
) {
  if (q && !filename.toLowerCase().includes(q.trim().toLowerCase()))
    return false;
  switch (filter) {
    case "pendingAi":
      return pending;
    case "reviewed":
      return reviewed;
    case "unreviewed":
      return !reviewed;
    default:
      return true;
  }
}
