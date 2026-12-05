import { linkOptions } from "@tanstack/react-router";

export function imageReturnTarget(
  model: string,
  {
    fromBatch,
    queue,
    tag,
  }: { fromBatch?: string; queue?: "pending"; tag?: string },
) {
  if (fromBatch)
    return linkOptions({
      to: "/models/$model/changesets/$batch",
      params: { model, batch: fromBatch },
    });
  if (queue)
    return linkOptions({ to: "/models/$model/changesets", params: { model } });
  return linkOptions({
    to: "/models/$model",
    params: { model },
    search: { tab: "samples", tag },
  });
}
