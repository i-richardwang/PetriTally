import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  datasetImageAdditionSchema,
  datasetImageRefSchema,
  datasetImageRemovalSchema,
  datasetRefSchema,
  datasetUpdateSchema,
  newDatasetImageAdditionSchema,
} from "../domain/datasets/schema";
import { modelRefSchema } from "../domain/models/schema";
import {
  addExperimentObservationImages,
  addExperimentObservationImagesToNewDataset,
  removeDatasetImages,
  updateDataset as updateDatasetService,
} from "../server/datasets/public";
import {
  datasetDetail,
  datasetImageDetail,
  modelDatasetsDetail,
} from "../server/queries/public";
import { requireAccount } from "./access";

export const getDatasetDetail = createServerFn({ method: "GET" })
  .validator(datasetRefSchema)
  .handler(async ({ data }) =>
    datasetDetail(data.dataset, (await requireAccount()).id),
  );

export const getModelDatasets = createServerFn({ method: "GET" })
  .validator(modelRefSchema)
  .handler(({ data }) => modelDatasetsDetail(data.model));

export const getDatasetImageDetail = createServerFn({ method: "GET" })
  .validator(
    datasetImageRefSchema.extend({ pendingAi: z.boolean().optional() }),
  )
  .handler(({ data: { pendingAi, ...ref } }) =>
    datasetImageDetail(ref, pendingAi),
  );

export const createDatasetMemberships = createServerFn({ method: "POST" })
  .validator(datasetImageAdditionSchema)
  .handler(({ data }) => addExperimentObservationImages(data));

export const createDatasetFromImages = createServerFn({ method: "POST" })
  .validator(newDatasetImageAdditionSchema)
  .handler(({ data }) => addExperimentObservationImagesToNewDataset(data));

export const updateDataset = createServerFn({ method: "POST" })
  .validator(datasetUpdateSchema)
  .handler(({ data }) => updateDatasetService(data));

export const removeFromDataset = createServerFn({ method: "POST" })
  .validator(datasetImageRemovalSchema)
  .handler(({ data }) => removeDatasetImages(data));
