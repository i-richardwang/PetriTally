import { m } from "../paraglide/messages";

export function found<T>(read: T | null): T {
  if (read === null) throw new Error(m.error_not_found());
  return read;
}
