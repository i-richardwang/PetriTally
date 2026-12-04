import { m } from "../paraglide/messages";

export function documentTitle(page?: string): string {
  return page === undefined
    ? m.app_name()
    : m.document_title({ page, app: m.app_name() });
}
