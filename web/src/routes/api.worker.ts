import { createFileRoute } from "@tanstack/react-router";

import { requireEnrolledWorker } from "../server/transport/http/worker";

export const Route = createFileRoute("/api/worker")({
  server: { middleware: [requireEnrolledWorker] },
});
