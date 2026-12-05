import type { ExperimentObservation } from "../../domain/experiments/schema";
import { identifierLabel } from "../../domain/identifiers/schema";
import { countsEveryClass } from "../../domain/models/classes";
import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { countedClassesLabel, modelName } from "../../ui/model-names";

export function observationQuestion(
  observation: ExperimentObservation,
  model: Model,
  { nameModel }: { nameModel: boolean },
): string {
  return joinFacts([
    ...(nameModel ? [modelName(model)] : []),
    ...(countsEveryClass(observation.countedClasses, model.classes)
      ? []
      : [countedClassesLabel(observation.countedClasses)]),
  ]);
}

export function joinFacts(facts: readonly string[]): string {
  return facts.reduce(
    (first, second) =>
      first === "" ? second : m.experiment_facts_joined({ first, second }),
    "",
  );
}

export function bindingLabel(pin: string | null, effective: string | null) {
  return effective
    ? pin
      ? m.exp_pinned_version({ version: identifierLabel(effective) })
      : m.exp_follow_version({ version: identifierLabel(effective) })
    : m.exp_no_version();
}
