import { unitPageShown } from "../../domain/experiments/paging";
import type {
  ExperimentDesign,
  ExperimentView,
  ExperimentViewRead,
  UnitPageRequest,
} from "../../domain/experiments/read-model";
import { type Executor, snapshot } from "../infra/db/client";
import { experimentDesign } from "./experiment-design";
import { experimentFrame } from "./experiment-frame";
import { experimentSummary } from "./experiment-summary";
import { experimentUnitPage } from "./experiment-unit-page";
import { modelOptions, versionOptions } from "./model-options";

export function experimentPage(experimentId: string, view: ExperimentView) {
  return snapshot(async (db) => {
    const design = await experimentDesign(experimentId, db);
    if (!design) return null;
    // Fetch frame in parallel with the view to avoid serializing the common valid-page path.
    const [frame, models, versions, shown] = await Promise.all([
      experimentFrame(design, db),
      design.observations.length ? [] : modelOptions(db),
      versionOptions(design.experiment.modelId, db),
      readView(design, view, db),
    ]);
    return "instead" in shown
      ? shown
      : { frame, models, versions, view: shown };
  });
}

async function readView(
  design: ExperimentDesign,
  view: ExperimentView,
  db: Executor,
): Promise<ExperimentViewRead | { instead: UnitPageRequest }> {
  switch (view.tab) {
    case "units": {
      const shown = unitPageShown(
        view.units,
        await experimentUnitPage(design, view.units, db),
      );
      return "instead" in shown ? shown : { tab: "units", units: shown.page };
    }
    case "summary":
      return { tab: "summary", summary: await experimentSummary(design, db) };
    case "treatments":
      return { tab: "treatments" };
  }
}
