export function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden className="ui-avatar">
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => Array.from(word)[0] ?? "")
        .join("")
        .toUpperCase()}
    </span>
  );
}
