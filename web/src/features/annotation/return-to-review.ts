import { linkOptions } from "@tanstack/react-router";

import type { SampleFilters } from "../../domain/corpus/filters";

export function imageReturnTarget(
  model: string,
  {
    task,
    queue,
    tag,
    split,
    filter,
    q,
  }: SampleFilters & { task?: string; queue?: "pending" },
) {
  return linkOptions({
    to: "/models/$model",
    params: { model },
    search:
      task || queue
        ? { tab: "review" as const, task }
        : { tab: "samples" as const, tag, split, filter, q },
  });
}
