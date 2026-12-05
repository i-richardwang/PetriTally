import { createFileRoute } from "@tanstack/react-router";

import { trainingEpochReportSchema } from "../domain/training/schema";
import { recordTrainingEpoch } from "../server/training/public";
import {
  parseAttemptOwner,
  parseWorkerJson,
  workerErrorResponse,
} from "../server/transport/http/worker";

export const Route = createFileRoute("/api/worker/training/runs/$runId/epochs")(
  {
    server: {
      handlers: {
        POST: async ({ params, request, context }) => {
          try {
            const owner = parseAttemptOwner(request, context.workerId);
            const report = await parseWorkerJson(
              request,
              trainingEpochReportSchema,
            );
            return Response.json(
              await recordTrainingEpoch(params.runId, report, owner),
            );
          } catch (error) {
            return workerErrorResponse(error, "Training epoch report failed");
          }
        },
      },
    },
  },
);
