import type { CountAccuracy } from "../../domain/models/read-model";
import { formatDecimal, formatDecimalChange } from "../../ui/numbers";

export function totalError(accuracy: CountAccuracy): number {
  return Object.values(accuracy.meanError).reduce(
    (sum, error) => sum + error,
    0,
  );
}

const ERROR_DIGITS = 2;

export function formatError(error: number): string {
  return formatDecimal(error, ERROR_DIGITS);
}

export function formatErrorChange(change: number): string {
  return formatDecimalChange(change, ERROR_DIGITS);
}

export type Movement = "better" | "worse" | "none";

// Compare formatted values so sub-display differences report "none".
export function movement(from: number, to: number): Movement {
  if (formatError(from) === formatError(to)) return "none";
  return to < from ? "better" : "worse";
}
