import type { EpochObservation } from "./history";

/** Highest measured fitness; missing scores never compete with measured scores. */
export function bestEpoch<T extends EpochObservation>(epochs: T[]): T | null {
  let best: T | null = null;
  let highestFitness = -Infinity;
  for (const epoch of epochs) {
    if (epoch.fitness !== undefined && epoch.fitness > highestFitness) {
      best = epoch;
      highestFitness = epoch.fitness;
    }
  }
  return best;
}
