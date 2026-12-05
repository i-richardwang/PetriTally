import { createFileRoute } from "@tanstack/react-router";

import { claimTrainingRun } from "../server/training/public";
import {
  parseWorkerSession,
  workerErrorResponse,
} from "../server/transport/http/worker";

export const Route = createFileRoute("/api/worker/training/claim")({
  server: {
    handlers: {
      POST: async ({ request, context }) => {
        try {
          const owner = parseWorkerSession(request, context.workerId);
          return Response.json({ run: await claimTrainingRun(owner) });
        } catch (error) {
          return workerErrorResponse(error, "Training run claim failed");
        }
      },
    },
  },
});
