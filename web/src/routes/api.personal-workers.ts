import { createFileRoute } from "@tanstack/react-router";

import { handlePersonalWorkerEnrollment } from "../server/transport/http/personal-worker";

export const Route = createFileRoute("/api/personal-workers")({
  server: {
    handlers: {
      POST: ({ request }) => handlePersonalWorkerEnrollment(request),
    },
  },
});
