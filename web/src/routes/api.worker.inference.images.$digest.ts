import { createFileRoute } from "@tanstack/react-router";

import { apiResponse } from "../server/transport/http/failure";
import { imageResponse } from "../server/transport/http/image-files";

export const Route = createFileRoute("/api/worker/inference/images/$digest")({
  server: {
    handlers: {
      GET: ({ params }) => apiResponse(() => imageResponse(params.digest)),
    },
  },
});
