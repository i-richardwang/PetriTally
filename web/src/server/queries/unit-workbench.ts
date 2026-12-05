import type { UnitRef } from "../../domain/experiments/schema";
import { listModelTags } from "../corpus/public";
import { snapshot } from "../infra/db/client";
import { type UnitView, unitDetail } from "./unit-detail";

export function unitWorkbench(ref: UnitRef, view: UnitView) {
  return snapshot(async (db) => {
    const series = await unitDetail(ref, view, db);
    if (!series || "instead" in series) return series;
    const tags = series.shown
      ? await listModelTags(series.shown.model.id, db)
      : [];
    return { ...series, tags };
  });
}
