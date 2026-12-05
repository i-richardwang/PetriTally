import { createFileRoute } from "@tanstack/react-router";

import { auth } from "../server/auth/public";
export const Route = createFileRoute("/.well-known/$")({
  server: {
    handlers: {
      GET: async ({ request }) => (await auth()).handler(request),
      HEAD: async ({ request }) => (await auth()).handler(request),
    },
  },
});
