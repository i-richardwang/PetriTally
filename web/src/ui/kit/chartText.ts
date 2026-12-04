import { useClientValue } from "./clientValue";

const ELLIPSIS = "…";
const widths = new Map<string, number>();
let context: CanvasRenderingContext2D | null | undefined;

function textWidth(text: string): number {
  const cached = widths.get(text);
  if (cached !== undefined) return cached;
  if (context === undefined)
    context = document.createElement("canvas").getContext("2d");
  if (!context) return 0;
  // 12px matches --text-xs axis label typography.
  context.font = `12px ${getComputedStyle(document.body).fontFamily}`;
  const width = context.measureText(text).width;
  widths.set(text, width);
  return width;
}

export function fitText(text: string, width: number): string {
  if (typeof document === "undefined" || textWidth(text) <= width) return text;
  const characters = Array.from(text);
  for (let length = characters.length - 1; length > 0; length -= 1) {
    const cut = characters.slice(0, length).join("") + ELLIPSIS;
    if (textWidth(cut) <= width) return cut;
  }
  return "";
}

export function useValueAxisWidth(
  values: readonly number[],
  format: (value: number) => string,
): number {
  return (
    useClientValue(
      () => Math.max(0, ...values.map((value) => textWidth(format(value)))),
      0,
    ) + 16
  );
}
