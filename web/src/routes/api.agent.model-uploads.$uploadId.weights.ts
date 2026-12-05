import { createFileRoute } from "@tanstack/react-router";

import { apiResponse } from "../server/transport/http/failure";
import { serveModelWeightsUpload } from "../server/transport/http/model-upload";

export const Route = createFileRoute(
  "/api/agent/model-uploads/$uploadId/weights",
)({
  server: {
    handlers: {
      PUT: ({ params, request }) =>
        apiResponse(() => serveModelWeightsUpload(params.uploadId, request)),
    },
  },
});
