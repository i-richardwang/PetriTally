import { createFileRoute } from "@tanstack/react-router";

import {
  serveCorpusImport,
  serveCorpusManifest,
} from "../server/transport/http/corpus-transfer";

export const Route = createFileRoute("/api/transfer/models/$model")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        serveCorpusManifest(
          params.model,
          new URL(request.url).searchParams.get("tag"),
        ),
      PUT: ({ params, request, context }) =>
        serveCorpusImport(params.model, request, context.actorId),
    },
  },
});
