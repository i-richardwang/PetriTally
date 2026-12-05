import { createFileRoute } from "@tanstack/react-router";

import { serveMcp } from "../server/transport/mcp/server";

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      ANY: ({ request }) => serveMcp(request),
    },
  },
});
