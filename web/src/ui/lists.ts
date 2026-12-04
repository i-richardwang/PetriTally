import { getLocale } from "../paraglide/runtime";

export function formatList(items: readonly string[]): string {
  return new Intl.ListFormat(getLocale(), { type: "conjunction" }).format(
    items,
  );
}
