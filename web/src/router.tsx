import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";
import type { Crumb } from "./ui/shell/crumbs";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Evaluated at render time so breadcrumb labels resolve in the active request locale. */
    crumbs?: (match: {
      loaderData: unknown;
      params: Record<string, string>;
      search: Record<string, unknown>;
    }) => Crumb[];
  }
}

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPendingMs: 200,
    defaultPendingMinMs: 0,
  });
}
