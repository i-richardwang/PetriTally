import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { modelName } from "../../ui/model-names";
import type { Crumb } from "../../ui/shell/crumbs";

export function modelCrumbs(model: Model): Crumb[] {
  return [
    { label: m.models_label(), href: "/models" },
    { label: modelName(model), href: `/models/${model.id}` },
  ];
}

export function datasetCrumbs(
  model: Model,
  dataset: { id: string; name: string },
): Crumb[] {
  return [
    ...modelCrumbs(model),
    { label: dataset.name, href: `/datasets/${dataset.id}` },
  ];
}
