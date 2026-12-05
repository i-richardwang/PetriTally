import { createFileRoute } from "@tanstack/react-router";

import { imageResponse } from "../server/transport/http/image-files";
import { handleCanonicalImageUpload } from "../server/transport/http/image-upload";
import { scopedRequest } from "../server/transport/http/scoped-request";

export const Route = createFileRoute("/api/images/$digest")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        scopedRequest(request, ["models"], () => imageResponse(params.digest)),
      PUT: ({ params, request }) =>
        scopedRequest(request, ["models"], () =>
          handleCanonicalImageUpload(params.digest, request),
        ),
    },
  },
});
