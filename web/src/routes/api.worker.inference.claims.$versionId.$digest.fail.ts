import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { inferenceTargetSchema } from "../domain/inference/assignments";
import { inferenceFailureSchema } from "../domain/inference/tasks";
import { failInferenceTask } from "../server/inference/public";
import {
  parseAttemptOwner,
  parseWorkerJson,
  parseWorkerValue,
  workerErrorResponse,
} from "../server/transport/http/worker";

export const Route = createFileRoute(
  "/api/worker/inference/claims/$versionId/$digest/fail",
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
          const { failure } = await parseWorkerJson(
            request,
            z.strictObject({
              failure: inferenceFailureSchema,
            }),
          );
          await failInferenceTask(target, failure, owner);
          return Response.json({});
        } catch (error) {
          return workerErrorResponse(
            error,
            "Could not report inference failure",
          );
        }
      },
    },
  },
});
