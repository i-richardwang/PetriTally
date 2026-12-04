import { AsyncLocalStorage } from "node:async_hooks";

import { getCookie, setCookie } from "@tanstack/react-start/server";

import {
  cookieMaxAge,
  cookieName,
  extractLocaleFromRequest,
  overwriteServerAsyncLocalStorage,
  type ParaglideAsyncLocalStorage,
} from "../../../paraglide/runtime";

type LocaleScope = Parameters<ParaglideAsyncLocalStorage["run"]>[0];

// Install AsyncLocalStorage once so Paraglide resolves locale per SSR request.
const localeScope = new AsyncLocalStorage<LocaleScope>();
overwriteServerAsyncLocalStorage(localeScope);

function requestsDocument(request: Request): boolean {
  return request.headers.get("accept")?.includes("text/html") ?? false;
}

// Set the locale cookie on HTML document requests without one so client hydration matches SSR.
export function withRequestLocale<T>(request: Request, handle: () => T): T {
  const locale = extractLocaleFromRequest(request);
  if (requestsDocument(request) && getCookie(cookieName) !== locale) {
    setCookie(cookieName, locale, {
      path: "/",
      maxAge: cookieMaxAge,
      sameSite: "lax",
    });
  }
  return localeScope.run(
    { locale, origin: new URL(request.url).origin, messageCalls: new Set() },
    handle,
  );
}
