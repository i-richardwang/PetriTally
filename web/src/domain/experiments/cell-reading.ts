import type { ReviewSource } from "../annotation/schema";
import {
  chosenClasses,
  countClasses,
  sameClasses,
  type Tally,
} from "../models/classes";
import type { Model } from "../models/schema";
import type {
  CellReading,
  ObservationImageCell,
  ReviewState,
} from "./read-model";
import type { ExperimentObservation, ManualReading } from "./schema";

export function resolveCountedClasses(
  model: Pick<Model, "classes" | "countedClasses">,
  requested: readonly string[] | undefined,
): string[] {
  return requested
    ? chosenClasses(model.classes, requested)
    : [...model.countedClasses];
}

function cellKey(unit: string, observation: string): string {
  return `${unit}:${observation}`;
}

type PhotographEvidence = Pick<
  ObservationImageCell,
  | "annotationTally"
  | "proposalTally"
  | "detectionTally"
  | "detectionUnfound"
  | "unclear"
>;

export interface DayEvidence {
  image: PhotographEvidence | null;
  manual: Pick<ManualReading, "tally"> | null;
}

export interface EvidenceDay extends DayEvidence {
  observation: ExperimentObservation;
}

export interface UnitCell {
  image: ObservationImageCell | null;
  manual: ManualReading | null;
}

const EMPTY_CELL: UnitCell = { image: null, manual: null };

export type ObservationCells = ReadonlyMap<string, UnitCell>;

export function observationCells(
  images: readonly ObservationImageCell[],
  manualReadings: readonly ManualReading[],
): ObservationCells {
  const cells = new Map<string, UnitCell>();
  for (const image of images) {
    cells.set(cellKey(image.unit, image.observation), { image, manual: null });
  }
  for (const manual of manualReadings) {
    const key = cellKey(manual.unit, manual.observation);
    cells.set(key, { image: cells.get(key)?.image ?? null, manual });
  }
  return cells;
}

export function imageReview(image: ObservationImageCell): ReviewState {
  return image.annotationTally ? "reviewed" : "unreviewed";
}

// Precedence: review > proposal > detection. Only detections carry unfound classes.
function imageTally(image: PhotographEvidence | null | undefined): {
  tally: Tally;
  source: ReviewSource;
  unfound: string[];
} | null {
  if (!image) return null;
  if (image.annotationTally) {
    return { tally: image.annotationTally, source: "review", unfound: [] };
  }
  if (image.proposalTally) {
    return { tally: image.proposalTally, source: "proposal", unfound: [] };
  }
  if (image.detectionTally) {
    return {
      tally: image.detectionTally,
      source: "detection",
      unfound: image.detectionUnfound,
    };
  }
  return null;
}

export function cellReadingFromImage(
  image: PhotographEvidence | null | undefined,
  observation: Pick<ExperimentObservation, "countedClasses">,
): CellReading | null {
  const reading = imageTally(image);
  return reading
    ? {
        count: countClasses(reading.tally, observation.countedClasses),
        source: reading.source,
        unfound: reading.unfound,
      }
    : null;
}

// Missing keys in a manual tally mean unanswered (not zero), so all countedClasses must be present.
function manualReading(
  manual: Pick<ManualReading, "tally"> | null,
  observation: Pick<ExperimentObservation, "countedClasses">,
): CellReading | null {
  if (!manual) return null;
  const answered = observation.countedClasses.every((name) =>
    Object.hasOwn(manual.tally, name),
  );
  return answered
    ? {
        count: countClasses(manual.tally, observation.countedClasses),
        source: "manual",
        unfound: [],
      }
    : null;
}

export function cellReading(
  cell: DayEvidence | null | undefined,
  observation: Pick<ExperimentObservation, "countedClasses">,
): CellReading | null {
  if (!cell) return null;
  return (
    manualReading(cell.manual, observation) ??
    cellReadingFromImage(cell.image, observation)
  );
}

export interface UnitDay extends UnitCell {
  observation: ExperimentObservation;
}

export function unitDays(
  cells: ObservationCells,
  unit: string,
  observations: readonly ExperimentObservation[],
): UnitDay[] {
  return observations.map((observation) => ({
    observation,
    ...(cells.get(cellKey(unit, observation.id)) ?? EMPTY_CELL),
  }));
}

export function countChange(from: UnitDay, to: UnitDay): number | null {
  const alike =
    from.observation.modelId === to.observation.modelId &&
    sameClasses(from.observation.countedClasses, to.observation.countedClasses);
  if (!alike) return null;
  const before = cellReading(from, from.observation);
  const after = cellReading(to, to.observation);
  return before && after ? after.count - before.count : null;
}
