import { createFileRoute } from "@tanstack/react-router";

import { auth } from "../server/auth/public";
import { annotationResourceMetadata } from "../server/transport/mcp/access";

// Serves RFC 9728 MCP protected resource metadata, falling back to Better Auth
// for RFC 8414 authorization server discovery.
async function discover(request: Request): Promise<Response> {
  return (
    (await annotationResourceMetadata(request)) ??
    (await auth()).handler(request)
  );
}

export const Route = createFileRoute("/.well-known/$")({
  server: {
    handlers: {
      GET: ({ request }) => discover(request),
      HEAD: ({ request }) => discover(request),
    },
  },
});
