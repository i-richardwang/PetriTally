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
