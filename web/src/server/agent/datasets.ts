import { z } from "zod";

import { DatasetNotFoundError } from "../../domain/datasets/errors";
import { datasetOverviewSchema } from "../../domain/datasets/read-model";
import {
  datasetContentsSchema,
  datasetImageAdditionResultSchema,
  datasetImageAdditionSchema,
  datasetImageRemovalResultSchema,
  datasetImageRemovalSchema,
  datasetListRequestSchema,
  datasetRefSchema,
  datasetRequestSchema,
  datasetSchema,
  datasetUpdateSchema,
} from "../../domain/datasets/schema";
import {
  addExperimentObservationImages,
  createDataset,
  listDatasetOverviews,
  readDatasetContents,
  removeDatasetImages,
  updateDataset,
} from "../datasets/public";
import { command, query } from "./definition";

export const datasetOperations = [
  query({
    name: "list-datasets",
    description:
      "List datasets (optionally filtered by model) with total and reviewed image counts; only reviewed images enter training.",
    input: datasetListRequestSchema,
    output: z.array(datasetOverviewSchema),
    handler: ({ modelId }) => listDatasetOverviews(modelId),
  }),
  query({
    name: "get-dataset",
    description:
      "List a dataset's images by digest with review status, unclear flag, and assigned training split.",
    input: datasetRefSchema,
    output: datasetContentsSchema,
    handler: async ({ dataset }) => {
      const contents = await readDatasetContents(dataset);
      if (!contents) {
        throw new DatasetNotFoundError(`Unknown dataset: ${dataset}`);
      }
      return contents;
    },
  }),
  command({
    transaction: "operation",
    name: "create-dataset",
    description:
      "Create an empty dataset for a model. Name must be case-insensitively unique and filename-safe.",
    destructive: false,
    input: datasetRequestSchema,
    output: datasetSchema,
    handler: (input, db) => createDataset(input, db),
  }),
  command({
    transaction: "operation",
    name: "update-dataset",
    description:
      "Rename a dataset without affecting its images, splits, snapshots, or runs.",
    destructive: true,
    input: datasetUpdateSchema,
    output: datasetSchema,
    handler: (input, db) => updateDataset(input, db),
  }),
  command({
    transaction: "operation",
    name: "add-images-to-dataset",
    description:
      "Add observation images (by observation image IDs or `{experiment, observation}`) to a dataset for the same model. Idempotent (already-present images are counted as `existing`); splits are assigned at snapshot time.",
    destructive: false,
    input: datasetImageAdditionSchema,
    output: datasetImageAdditionResultSchema,
    handler: (input, db) => addExperimentObservationImages(input, db),
  }),
  command({
    transaction: "operation",
    name: "remove-images-from-dataset",
    description:
      "Remove images from a dataset by digest without deleting reviews or altering frozen snapshots. Idempotent (missing digests are counted as `absent`).",
    destructive: true,
    input: datasetImageRemovalSchema,
    output: datasetImageRemovalResultSchema,
    handler: (input, db) => removeDatasetImages(input, db),
  }),
];
