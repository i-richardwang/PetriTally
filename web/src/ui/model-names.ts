import type { Model } from "../domain/models/schema";
import { m } from "../paraglide/messages";
import { formatList } from "./lists";

const BUILTIN_MODEL_NAMES: ReadonlyMap<string, () => string> = new Map([
  ["seed-detector", m.builtin_model_seed_detector],
]);

const BUILTIN_CLASS_NAMES: ReadonlyMap<string, () => string> = new Map([
  ["ungerminated", m.builtin_class_ungerminated],
  ["germinated", m.builtin_class_germinated],
  ["empty", m.builtin_class_empty],
  ["dead", m.builtin_class_dead],
]);

export function modelName(model: Pick<Model, "id" | "name">): string {
  return BUILTIN_MODEL_NAMES.get(model.id)?.() ?? model.name;
}

export function classLabel(name: string): string {
  return BUILTIN_CLASS_NAMES.get(name)?.() ?? name;
}

export function countedClassesLabel(names: readonly string[]): string {
  return formatList(names.map(classLabel));
}
