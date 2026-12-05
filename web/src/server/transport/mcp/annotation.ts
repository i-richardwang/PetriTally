import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  inspectionTargetSchema,
  semanticOpSchema,
} from "../../../domain/annotation/changesets";
import { annotationRefSchema } from "../../../domain/annotation/schema";
import { annotationRunRequestSchema } from "../../../domain/annotation-runs/schema";
import {
  annotationPreviewSchema,
  annotationSubmitSchema,
  annotationTaskSchema,
} from "../../../domain/annotation-runs/tasks";
import { resourceIdSchema } from "../../../domain/identifiers/schema";
import { imageDigestSchema } from "../../../domain/images/schema";
import { classifyAgentFailure } from "../../agent/public";
import {
  type AnnotationPanel,
  cancelAnnotationRun,
  createAnnotationRun,
  inspectAnnotationRegion,
  nextAnnotationTask,
  previewAnnotationTask,
  readAnnotationContext,
  submitProposal,
  viewAnnotationTask,
} from "../../annotation-runs/public";
import {
  appendChanges,
  changesetDetail,
  createChangeset,
  listChangesets,
  submitChangeset,
} from "../../annotations/public";
import { snapshot } from "../../infra/db/client";
import { pendingAnnotationsDetail } from "../../queries/public";
import { readAnnotationReading } from "../../readings/public";
import { registerAnnotationPrompts } from "./annotation-prompts";
import { mcpErrorContent } from "./errors";

const toolRefSchema = annotationRefSchema
  .omit({ modelId: true })
  .extend({ model: resourceIdSchema });
const domainRef = ({ model, digest }: z.infer<typeof toolRefSchema>) => ({
  modelId: model,
  digest,
});

const textContent = (value: unknown) => ({
  type: "text" as const,
  text: typeof value === "string" ? value : JSON.stringify(value),
});
const content = (panels: AnnotationPanel[]) =>
  panels.map((panel) =>
    panel.kind === "image"
      ? {
          type: "image" as const,
          data: panel.bytes.toString("base64"),
          mimeType: "image/png",
        }
      : textContent(panel.value),
  );

export function registerAnnotationTools(server: McpServer, actor: string) {
  registerAnnotationPrompts(server);
  function register<S extends z.ZodObject>(
    name: string,
    description: string,
    inputSchema: S,
    annotations: ToolAnnotations,
    call: (args: z.infer<S>) => Promise<{
      content: (
        | ReturnType<typeof textContent>
        | { type: "image"; data: string; mimeType: string }
      )[];
    }>,
  ) {
    const schema: z.ZodType = inputSchema;
    server.registerTool(
      name,
      {
        description,
        inputSchema: schema,
        annotations: {
          destructiveHint: false,
          openWorldHint: false,
          ...annotations,
        },
      },
      async (args) => {
        try {
          // The SDK validates inputSchema before invoking call.
          return await call(args as z.infer<S>);
        } catch (error) {
          const { code, message } = classifyAgentFailure(error, name);
          return mcpErrorContent({ code, message });
        }
      },
    );
  }
  register(
    "annotation-inspect",
    "Inspect a local ROI, points or canonical box IDs with native-resolution CLEAN and numbered CANONICAL overlays, current revisionId and model instructions. All returned crop/box coordinates and subsequent changeset-append operations use original image pixels { x, y, width, height }.",
    inspectionTargetSchema.safeExtend({ ref: toolRefSchema }),
    { readOnlyHint: true },
    async ({ ref, ...target }) => ({
      content: content(await inspectAnnotationRegion(domainRef(ref), target)),
    }),
  );
  const identifier = z.strictObject({ id: z.uuid() });
  register(
    "changeset-create",
    "Open an independent multi-image calibration batch.",
    z.strictObject({
      model: resourceIdSchema,
      title: z.string().trim().min(1).max(160),
    }),
    { readOnlyHint: false },
    async (a) => ({
      content: [textContent(await createChangeset(a.model, a.title, actor))],
    }),
  );
  register(
    "changeset-append",
    "Append original-pixel ({ x, y, width, height }) semantic operations (add, update, remove, merge, split, flag) against the observed baseRevisionId. Replaying an identical append is idempotent. Local inspection establishes partial coverage only.",
    identifier.extend({
      digest: imageDigestSchema,
      baseRevisionId: z.uuid().nullable(),
      ops: z.array(semanticOpSchema).min(1).max(1000),
    }),
    { readOnlyHint: false },
    async (a) => ({
      content: [
        textContent(
          await appendChanges(a.id, a.digest, a.baseRevisionId, a.ops, actor),
        ),
      ],
    }),
  );
  register(
    "changeset-list",
    "List independent batches for a model.",
    z.strictObject({ model: resourceIdSchema }),
    { readOnlyHint: true },
    async (a) => ({ content: [textContent(await listChangesets(a.model))] }),
  );
  register(
    "changeset-read",
    "Read a batch, per-op receipts (applied, pending, rejected, reverted, conflicts) and affected corpus/experiment memberships.",
    identifier,
    { readOnlyHint: true },
    async (a) => ({
      content: [textContent(await snapshot((db) => changesetDetail(a.id, db)))],
    }),
  );
  register(
    "changeset-submit",
    "Freeze a batch for human review. Submitting changes no annotation: it marks operations that overlap other pending changes or no longer fit the current boxes as conflicts for the reviewer. Returns the batch with its operations; never retry to overwrite conflicts.",
    identifier,
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    async (a) => {
      await submitChangeset(a.id, actor);
      return {
        content: [
          textContent(await snapshot((db) => changesetDetail(a.id, db))),
        ],
      };
    },
  );
  register(
    "annotation-pending",
    "List up to 100 corpus/observation images awaiting AI annotation (active runs first to resume via annotation-next, then incomplete canonical coverage on models with instructions). Filter optionally by model.",
    z.strictObject({ model: resourceIdSchema.optional() }),
    { readOnlyHint: true },
    async (args) => {
      const queue = await pendingAnnotationsDetail(args.model);
      return {
        content: [
          textContent({
            ...queue,
            images: queue.images.map((image) => ({
              ...image,
              ref: { model: image.ref.modelId, digest: image.ref.digest },
            })),
          }),
        ],
      };
    },
  );
  register(
    "annotation-read",
    "Read current annotation layers for `(digest, model)`: canonical annotation (`revisionId`, `complete`), current model detection, per-image pending AI changes and active run progress. Only confirmed annotations and detection contribute photographic experiment readings.",
    z.strictObject({ ref: toolRefSchema }),
    { readOnlyHint: true },
    async (args) => ({
      content: [textContent(await readAnnotationReading(domainRef(args.ref)))],
    }),
  );
  register(
    "annotation-start",
    "Start a tiled annotation run for `(digest, model)`. Optional `input` seeds boxes (explicit list or source: `review`, `pending`, `detection`); optional `scope` (source-pixel boxes, requires `input`) redraws only intersecting regions. Fails if a run is already active (resume with `annotation-next`); completing the run submits pending AI suggestions for in-place human review.",
    annotationRunRequestSchema.extend({ ref: toolRefSchema }),
    { readOnlyHint: false },
    async (args) => {
      const run = await createAnnotationRun({
        ...args,
        ref: domainRef(args.ref),
      });
      return { content: [textContent({ progress: run.progress })] };
    },
  );
  register(
    "annotation-next",
    "Return the next pending region `taskId` and progress for an active run. Returns the same region until accepted via `annotation-submit`.",
    z.strictObject({ ref: toolRefSchema }),
    { readOnlyHint: true },
    async (args) => ({
      content: [textContent(await nextAnnotationTask(domainRef(args.ref)))],
    }),
  );
  register(
    "annotation-cancel",
    "Cancel an active annotation run and discard its accepted regions.",
    z.strictObject({ ref: toolRefSchema }),
    { readOnlyHint: false, destructiveHint: true },
    async (args) => {
      await cancelAnnotationRun(domainRef(args.ref));
      return { content: [textContent({ cancelled: true })] };
    },
  );
  register(
    "annotation-context",
    "Load the run's shared image overview, classes and instructions. Reuse them for regions with the same contextId. Call at conversation start, when contextId changes, or after context loss.",
    annotationTaskSchema,
    { readOnlyHint: true },
    async (args) => ({
      content: content(await readAnnotationContext(args.taskId)),
    }),
  );
  register(
    "annotation-view",
    "View one region: CLEAN, optional INITIAL reference boxes, source geometry and contextId. Load annotation-context if its context is not already available. Follow that context's classes and instructions.",
    annotationTaskSchema,
    { readOnlyHint: true },
    async (args) => {
      return {
        content: content(await viewAnnotationTask(args.taskId)),
      };
    },
  );
  register(
    "annotation-preview",
    "Preview a complete proposal with normalized box_2d edges. Returns CLEAN, PROPOSED and proposalId. Inspect the images before submitting.",
    annotationPreviewSchema,
    { readOnlyHint: false },
    async (args) => {
      const { panels, proposalId } = await previewAnnotationTask(args.taskId, {
        instances: args.instances,
      });
      return {
        content: [textContent({ proposalId }), ...content(panels)],
      };
    },
  );
  register(
    "annotation-submit",
    "Accept exactly the previewed proposal. Idempotent for the same proposalId. Accepting the last region completes the run.",
    annotationSubmitSchema,
    { readOnlyHint: false, idempotentHint: true },
    async (args) => ({
      content: [
        textContent(await submitProposal(args.taskId, args.proposalId, actor)),
      ],
    }),
  );
}
