import { Absent } from "./Absent";
import { formatDecimal } from "./numbers";

export function Metric({ value }: { value: number | null }) {
  return value === null ? <Absent /> : formatDecimal(value, 3);
}
