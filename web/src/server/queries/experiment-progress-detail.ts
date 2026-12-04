import type { ExperimentProgress } from "../../domain/experiments/read-model";
import { readExperimentRecord } from "../experiments/public";
import { snapshot } from "../infra/db/client";
import { countPhotographs } from "./experiment-records";

export function experimentProgressDetail(
  experimentId: string,
): Promise<ExperimentProgress | null> {
  return snapshot(async (db) => {
    if (!(await readExperimentRecord(experimentId, db))) return null;
    return (await countPhotographs(experimentId, db)).progress;
  });
}
