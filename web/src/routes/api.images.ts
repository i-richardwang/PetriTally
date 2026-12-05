import { createFileRoute } from "@tanstack/react-router";

import { handleImageUpload } from "../server/transport/http/image-upload";
import { scopedRequest } from "../server/transport/http/scoped-request";

export const Route = createFileRoute("/api/images")({
  server: {
    handlers: {
      POST: ({ request }) =>
        scopedRequest(request, ["experiments", "models"], () =>
          handleImageUpload(request),
        ),
    },
  },
});
