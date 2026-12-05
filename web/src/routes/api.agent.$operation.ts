import { createFileRoute } from "@tanstack/react-router";

import { serveAgentOperationCall } from "../server/transport/http/agent";
import { apiResponse } from "../server/transport/http/failure";

export const Route = createFileRoute("/api/agent/$operation")({
  server: {
    handlers: {
      POST: ({ params, request }) =>
        apiResponse(() => serveAgentOperationCall(params.operation, request)),
    },
  },
});
