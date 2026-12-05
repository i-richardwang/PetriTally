import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start";

import { loginPath, requestedPath } from "./domain/auth/navigation";
import { mapBusinessErrors } from "./functions/errors";
import { apiRequestAuthorization } from "./server/transport/http/authorization";
import { withRequestLocale } from "./server/transport/http/locale";
import { readSession, redirect } from "./server/transport/http/session";

// Routes that bypass browser session gating because they are public or perform their own credential checks (API key, worker token, OAuth/MCP).
function answersForItself(pathname: string): boolean {
  return (
    pathname === "/healthz" ||
    pathname === "/login" ||
    pathname === "/worker-package.json" ||
    pathname.startsWith("/worker-package/") ||
    pathname === "/api/experiments/mcp" ||
    pathname === "/api/annotation/mcp" ||
    pathname.startsWith("/api/agent/") ||
    pathname.startsWith("/api/worker/") ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/.well-known/")
  );
}

const requireSession = createMiddleware().server(
  async ({ request, pathname, handlerType, next }) => {
    const proceed = (actorId?: string) => next({ context: { actorId } });
    if (answersForItself(pathname)) {
      return proceed();
    }
    const bearerRealm = await apiRequestAuthorization(pathname, request);
    if (bearerRealm !== null) {
      return bearerRealm
        ? proceed(bearerRealm)
        : new Response("Unauthorized", { status: 401 });
    }
    const user = await readSession(request.headers);
    if (user) {
      return proceed(user.id);
    }
    if (handlerType === "serverFn" || pathname.startsWith("/api/")) {
      return new Response("Unauthorized", { status: 401 });
    }
    return redirect(loginPath(requestedPath(request)));
  },
);

const resolveLocale = createMiddleware().server(({ request, next }) =>
  withRequestLocale(request, () => next()),
);

const requireSameOriginServerFunction = createCsrfMiddleware({
  filter: ({ handlerType }) => handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  functionMiddleware: [mapBusinessErrors],
  requestMiddleware: [
    requireSameOriginServerFunction,
    resolveLocale,
    requireSession,
  ],
}));
