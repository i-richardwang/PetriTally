import { createFileRoute } from "@tanstack/react-router";

import { inferenceTargetSchema } from "../domain/inference/assignments";
import { renewInferenceTask } from "../server/inference/public";
import {
  parseAttemptOwner,
  parseWorkerValue,
  workerErrorResponse,
} from "../server/transport/http/worker";

export const Route = createFileRoute(
  "/api/worker/inference/claims/$versionId/$digest/lease",
)({
  server: {
    handlers: {
      POST: async ({ params, request, context }) => {
        try {
          const target = parseWorkerValue(
            params,
            inferenceTargetSchema,
            "Inference target",
          );
          const owner = parseAttemptOwner(request, context.workerId);
          return Response.json(await renewInferenceTask(target, owner));
        } catch (error) {
          return workerErrorResponse(error, "Could not renew inference lease");
        }
      },
    },
  },
});
