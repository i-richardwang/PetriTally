import { createServerFn } from "@tanstack/react-start";

import { corpusManifestSchema } from "../domain/corpus/manifest";
import {
  addSamplesSchema,
  createTagSchema,
  renameTagSchema,
  sampleSelectionSchema,
  splitSchema,
  tagRefSchema,
  tagSelectionSchema,
} from "../domain/corpus/schema";
import { modelRefSchema } from "../domain/models/schema";
import {
  addModelSamples,
  createModelTag,
  deleteModelTag,
  importCorpus,
  listModelTags,
  removeModelSamples,
  renameModelTag,
  setSampleSplit,
  tagModelSamples,
} from "../server/corpus/public";
import { requireAccount } from "./access";
export const getModelTags = createServerFn({ method: "GET" })
  .validator(modelRefSchema)
  .handler(({ data }) => listModelTags(data.model));
export const importCorpusManifest = createServerFn({ method: "POST" })
  .validator(corpusManifestSchema)
  .handler(async ({ data }) =>
    importCorpus(data, false, (await requireAccount()).id),
  );
export const addModelSamplesAction = createServerFn({ method: "POST" })
  .validator(addSamplesSchema)
  .handler(async ({ data }) =>
    addModelSamples(data, undefined, (await requireAccount()).id),
  );
export const removeModelSamplesAction = createServerFn({ method: "POST" })
  .validator(sampleSelectionSchema)
  .handler(({ data }) => removeModelSamples(data));
export const setSampleSplitAction = createServerFn({ method: "POST" })
  .validator(splitSchema)
  .handler(({ data }) => setSampleSplit(data));
export const createModelTagAction = createServerFn({ method: "POST" })
  .validator(createTagSchema)
  .handler(({ data }) => createModelTag(data));
export const renameModelTagAction = createServerFn({ method: "POST" })
  .validator(renameTagSchema)
  .handler(({ data }) => renameModelTag(data));
export const deleteModelTagAction = createServerFn({ method: "POST" })
  .validator(tagRefSchema)
  .handler(({ data }) => deleteModelTag(data));
export const attachTagAction = createServerFn({ method: "POST" })
  .validator(tagSelectionSchema)
  .handler(({ data }) => tagModelSamples(data, true));
export const detachTagAction = createServerFn({ method: "POST" })
  .validator(tagSelectionSchema)
  .handler(({ data }) => tagModelSamples(data, false));
