import { ColorSwatch } from "../../ui/kit/ColorSwatch";
import { chartColor } from "../../ui/kit/Legend";

export function TreatmentDot({ position }: { position: number }) {
  return <ColorSwatch color={chartColor(position - 1)} />;
}
