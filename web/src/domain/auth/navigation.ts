const DEFAULT_RETURN_PATH = "/";
const AUTH_PATHS = new Set(["/login"]);

export function returnPath(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return DEFAULT_RETURN_PATH;
  }
  const destination = new URL(value, "http://seedbuddy.local");
  if (AUTH_PATHS.has(destination.pathname)) return DEFAULT_RETURN_PATH;
  return `${destination.pathname}${destination.search}`;
}

export function loginPath(destination: unknown): string {
  const target = returnPath(destination);
  if (target === DEFAULT_RETURN_PATH) return "/login";
  return `/login?${new URLSearchParams({ returnTo: target })}`;
}

export function requestedPath(request: Request): string {
  const { pathname, search } = new URL(request.url);
  return returnPath(`${pathname}${search}`);
}

// True when query params carry a signed OAuth authorization request.
export function carriesAuthorizationRequest(search: URLSearchParams): boolean {
  return search.has("client_id") && search.has("sig");
}
