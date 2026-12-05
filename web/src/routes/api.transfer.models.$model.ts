import { createFileRoute } from "@tanstack/react-router";

import {
  serveCorpusImport,
  serveCorpusManifest,
} from "../server/transport/http/corpus-transfer";
import { scopedRequest } from "../server/transport/http/scoped-request";

export const Route = createFileRoute("/api/transfer/models/$model")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        scopedRequest(request, ["models"], () =>
          serveCorpusManifest(
            params.model,
            new URL(request.url).searchParams.get("tagName"),
          ),
        ),
      PUT: ({ params, request }) =>
        scopedRequest(request, ["models"], (actor) =>
          serveCorpusImport(params.model, request, actor),
        ),
    },
  },
});
