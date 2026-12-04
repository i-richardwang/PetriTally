export function ColorSwatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="ui-color-swatch"
      style={{ background: color }}
    />
  );
}
