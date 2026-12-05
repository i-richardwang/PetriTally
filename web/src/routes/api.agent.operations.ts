import { createFileRoute } from "@tanstack/react-router";

import { serveAgentInterface } from "../server/transport/http/agent";
import { apiResponse } from "../server/transport/http/failure";

export const Route = createFileRoute("/api/agent/operations")({
  server: {
    handlers: {
      GET: ({ request }) => apiResponse(() => serveAgentInterface(request)),
    },
  },
});
