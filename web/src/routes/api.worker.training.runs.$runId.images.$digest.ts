import { createFileRoute } from "@tanstack/react-router";

import { verifyTrainingSnapshotImage } from "../server/training/public";
import { httpFailure } from "../server/transport/http/failure";
import { imageResponse } from "../server/transport/http/image-files";
import {
  parseAttemptOwner,
  workerErrorResponse,
} from "../server/transport/http/worker";

export const Route = createFileRoute(
  "/api/worker/training/runs/$runId/images/$digest",
)({
  server: {
    handlers: {
      GET: async ({ params, request, context }) => {
        try {
          const owner = parseAttemptOwner(request, context.workerId);
          if (
            !(await verifyTrainingSnapshotImage(
              params.runId,
              params.digest,
              owner,
            ))
          )
            return httpFailure("Not found", 404);
          return imageResponse(params.digest);
        } catch (error) {
          return workerErrorResponse(error, "Training image request failed");
        }
      },
    },
  },
});
