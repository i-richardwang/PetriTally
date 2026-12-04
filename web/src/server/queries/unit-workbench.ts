import type { UnitRef } from "../../domain/experiments/schema";
import { snapshot } from "../infra/db/client";
import { modelDatasetsDetail } from "./model-datasets-detail";
import { type UnitView, unitDetail } from "./unit-detail";

export function unitWorkbench(ref: UnitRef, view: UnitView) {
  return snapshot(async (db) => {
    const series = await unitDetail(ref, view, db);
    if (!series || "instead" in series) return series;
    const datasets = series.shown
      ? await modelDatasetsDetail(series.shown.model.id, db)
      : [];
    return { ...series, datasets };
  });
}
