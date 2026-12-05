import { z } from "zod";

import {
  addSamplesSchema,
  createTagSchema,
  renameTagSchema,
  sampleSelectionSchema,
  splitSchema,
  tagRefSchema,
  tagSchema,
  tagSelectionSchema,
} from "../../domain/corpus/schema";
import { resourceIdSchema } from "../../domain/identifiers/schema";
import { imageDigestSchema } from "../../domain/images/schema";
import { modelRefSchema } from "../../domain/models/schema";
import {
  addModelSamples,
  createModelTag,
  deleteModelTag,
  listModelTags,
  listSampleOverviews,
  removeModelSamples,
  renameModelTag,
  setSampleSplit,
  tagModelSamples,
} from "../corpus/public";
import { findImages } from "../queries/public";
import { command, query } from "./definition";
export const corpusOperations = [
  query({
    name: "find-images",
    description:
      "Resolve an image name or workbench URL, optionally within a model and tag.",
    input: z.strictObject({
      image: z.string().min(1),
      model: resourceIdSchema.optional(),
      tag: z.uuid().optional(),
    }),
    output: z.array(
      z.strictObject({
        ref: z.strictObject({
          digest: imageDigestSchema,
          modelId: resourceIdSchema,
        }),
        filename: z.string(),
        places: z.array(
          z.union([
            z.strictObject({ model: z.string() }),
            z.strictObject({
              experiment: z.string(),
              unit: z.string(),
              observedOn: z.string(),
            }),
          ]),
        ),
      }),
    ),
    handler: ({ image, model, tag }) => findImages(image, model, tag),
  }),
  query({
    name: "list-model-tags",
    description: "List tags on one model.",
    input: modelRefSchema,
    output: z.array(tagSchema),
    handler: ({ model }) => listModelTags(model),
  }),
  query({
    name: "list-model-samples",
    description:
      "List sample filenames, confirmed annotations, splits, historical locks and tag IDs.",
    input: modelRefSchema.extend({ tag: z.uuid().optional() }),
    output: z.array(
      z.strictObject({
        digest: imageDigestSchema,
        filename: z.string(),
        confirmed: z.boolean(),
        split: z.enum(["train", "val"]).nullable(),
        splitLocked: z.boolean(),
        tags: z.array(z.uuid()),
      }),
    ),
    handler: async ({ model, tag }) =>
      (await listSampleOverviews(model, undefined, tag ? [tag] : [])).map(
        (image) => ({
          digest: image.digest,
          filename: image.filename,
          confirmed: image.state === "reviewed",
          split: image.split,
          splitLocked: image.splitLocked,
          tags: image.tags,
        }),
      ),
  }),
  command({
    name: "add-model-samples",
    description:
      "Add stored photos or experiment photos to the model corpus, optionally assigning tags.",
    input: addSamplesSchema,
    output: z.strictObject({ added: z.int(), existing: z.int() }),
    transaction: "operation",
    destructive: false,
    handler: (data, db) => addModelSamples(data, db),
  }),
  command({
    name: "remove-model-samples",
    description: "Remove samples while preserving annotations and snapshots.",
    input: sampleSelectionSchema,
    output: z.strictObject({ removed: z.int(), absent: z.int() }),
    transaction: "operation",
    destructive: true,
    handler: (data, db) => removeModelSamples(data, db),
  }),
  command({
    name: "set-sample-split",
    description:
      "Assign train or validation. Images used for training can never enter validation.",
    input: splitSchema,
    output: z.null(),
    transaction: "operation",
    destructive: true,
    handler: (data, db) => setSampleSplit(data, db),
  }),
  command({
    name: "create-model-tag",
    description: "Create an empty tag on a model.",
    input: createTagSchema,
    output: tagSchema,
    transaction: "operation",
    destructive: false,
    handler: (data, db) => createModelTag(data, db),
  }),
  command({
    name: "rename-model-tag",
    description: "Rename a tag on this model.",
    input: renameTagSchema,
    output: tagSchema,
    transaction: "operation",
    destructive: true,
    handler: (data, db) => renameModelTag(data, db),
  }),
  command({
    name: "delete-model-tag",
    description:
      "Delete the tag and its assignments while keeping all samples.",
    input: tagRefSchema,
    output: z.null(),
    transaction: "operation",
    destructive: true,
    handler: (data, db) => deleteModelTag(data, db),
  }),
  command({
    name: "tag-model-samples",
    description: "Attach a tag to selected samples.",
    input: tagSelectionSchema,
    output: z.null(),
    transaction: "operation",
    destructive: false,
    handler: (data, db) => tagModelSamples(data, true, db),
  }),
  command({
    name: "untag-model-samples",
    description: "Remove a tag from selected samples.",
    input: tagSelectionSchema,
    output: z.null(),
    transaction: "operation",
    destructive: true,
    handler: (data, db) => tagModelSamples(data, false, db),
  }),
];
