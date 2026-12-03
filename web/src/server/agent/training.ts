import { z } from "zod";

import { datasetRefSchema } from "../../domain/datasets/schema";
import { resourceIdSchema } from "../../domain/identifiers/schema";
import { modelRefSchema } from "../../domain/models/schema";
import { TrainingRunNotFoundError } from "../../domain/training/errors";
import {
  observedEpochSchema,
  offlineRunSchema,
  recordImportSchema,
} from "../../domain/training/history";
import {
  trainingControlSchema,
  trainingRecipeSchema,
  trainingRunSchema,
} from "../../domain/training/schema";
import {
  listModelTrainingRuns,
  listTrainingWorkerOverviews,
  readTrainingHistory,
} from "../queries/public";
import {
  controlTrainingRun,
  createTrainingRun,
  importTrainingRecord,
} from "../training/public";
import { command, query } from "./definition";

export const trainingOperations = [
  query({
    name: "list-training-workers",
    description:
      "List the workers training can be sent to and whether they are online: the shared ones, and the personal ones of the account this call acts for",
    input: z.strictObject({}),
    output: z.array(
      z.strictObject({
        workerId: resourceIdSchema,
        online: z.boolean(),
        personal: z.boolean(),
      }),
    ),
    handler: (_input, user) => listTrainingWorkerOverviews(user),
  }),
  command({
    transaction: "service",
    name: "start-training-run",
    description:
      "Freeze reviewed dataset contents and queue training on any shared worker or on the worker named, one that list-training-workers offers; returns immediately with a run id. Supply the complete immutable recipe.",
    destructive: false,
    input: datasetRefSchema.extend({
      recipe: trainingRecipeSchema,
      targetWorkerId: resourceIdSchema.nullable(),
    }),
    output: trainingRunSchema,
    handler: ({ dataset, recipe, targetWorkerId }, user) =>
      createTrainingRun(dataset, recipe, targetWorkerId, user),
  }),
  command({
    transaction: "operation",
    name: "import-training-record",
    description:
      "Import measured epochs for an existing imported model version, or record an independent run using its ID, recipe and external dataset. Repeated metrics must agree.",
    destructive: false,
    input: recordImportSchema,
    output: z.strictObject({ runId: resourceIdSchema }),
    handler: (input, db) => importTrainingRecord(input, db),
  }),
  query({
    name: "get-training-run",
    description:
      "Read training state, current execution identity and epoch metrics",
    input: z.strictObject({ runId: resourceIdSchema }),
    output: z.strictObject({
      run: z.union([trainingRunSchema, offlineRunSchema]),
      datasetId: resourceIdSchema.nullable(),
      epochs: z.array(observedEpochSchema),
      outputs: z.array(
        z.strictObject({
          id: resourceIdSchema,
          selectedEpoch: z.int().positive().nullable(),
        }),
      ),
    }),
    handler: async ({ runId }) => {
      const history = await readTrainingHistory({ runId });
      if (!history)
        throw new TrainingRunNotFoundError(`Unknown training run: ${runId}`);
      const { run, dataset, epochs, outputs } = history;
      return { run, datasetId: dataset?.id ?? null, epochs, outputs };
    },
  }),
  query({
    name: "list-training-runs",
    description: "List up to 100 recent training runs for a model",
    input: modelRefSchema,
    output: z.array(z.union([trainingRunSchema, offlineRunSchema])),
    handler: ({ model }) => listModelTrainingRuns(model),
  }),
  command({
    transaction: "service",
    name: "control-training-run",
    description:
      "Pause, cancel or resume a training run using the observed attempt number; resume can assign another worker that list-training-workers offers or explicitly restart",
    destructive: true,
    input: datasetRefSchema.extend({
      runId: resourceIdSchema,
      attempt: z.int().nonnegative(),
      control: trainingControlSchema,
    }),
    output: trainingRunSchema,
    handler: ({ dataset, runId, attempt, control }, user) =>
      controlTrainingRun(dataset, runId, attempt, control, user),
  }),
];
