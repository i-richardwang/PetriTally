import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { TRAINING_PHASES } from "../domain/training/schema";
import { enterTrainingPhase } from "../server/training/public";
import {
  parseAttemptOwner,
  parseWorkerJson,
  workerErrorResponse,
} from "../server/transport/http/worker";

const bodySchema = z.strictObject({
  phase: z.enum(TRAINING_PHASES),
});

export const Route = createFileRoute("/api/worker/training/runs/$runId/phase")({
  server: {
    handlers: {
      POST: async ({ params, request, context }) => {
        try {
          const owner = parseAttemptOwner(request, context.workerId);
          const { phase } = await parseWorkerJson(request, bodySchema);
          return Response.json(
            await enterTrainingPhase(params.runId, phase, owner),
          );
        } catch (error) {
          return workerErrorResponse(error, "Training phase transition failed");
        }
      },
    },
  },
});
