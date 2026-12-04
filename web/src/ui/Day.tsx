import { getLocale } from "../paraglide/runtime";

/** Formats a `YYYY-MM-DD` date in UTC so local time zones do not shift the calendar day. */
export function formatDay(day: string): string {
  return new Intl.DateTimeFormat(getLocale(), {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

export function Day({ value }: { value: string }) {
  return <time dateTime={value}>{formatDay(value)}</time>;
}
