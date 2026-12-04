import type { UnitNavigation, UnitPage, UnitPageRequest } from "./read-model";

export function unitPageShown(
  asked: UnitPageRequest,
  read: UnitPage | null,
): { page: UnitPage } | { instead: UnitPageRequest } {
  if (read === null) {
    return { instead: { ...asked, treatment: null, page: 1 } };
  }
  return asked.page > read.pages
    ? { instead: { ...asked, page: read.pages } }
    : { page: read };
}

export function unitPageHolding(
  { treatment, position }: Pick<UnitNavigation, "treatment" | "position">,
  pageSize: number,
): UnitPageRequest {
  return { treatment, page: Math.ceil(position / pageSize), pageSize };
}
