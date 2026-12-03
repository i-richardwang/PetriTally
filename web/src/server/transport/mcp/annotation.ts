import {
  createMcpHandler,
  type McpRequestContext,
  McpServer,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import packageJson from "../../../../package.json";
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
  decideChanges,
  listChangesets,
} from "../../annotations/public";
import { snapshot } from "../../infra/db/client";
import { findImages, pendingAnnotationsDetail } from "../../queries/public";
import { readAnnotationReading } from "../../readings/public";
import { admittedAccount, guardMcpRequest, serveAuthorized } from "./access";
import { registerAnnotationPrompts } from "./annotation-prompts";
import { mcpErrorContent } from "./errors";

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

/** One schema and handler per operation. */
function registerAnnotationTools(server: McpServer, actor: string) {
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
    inspectionTargetSchema.safeExtend({ ref: annotationRefSchema }),
    { readOnlyHint: true },
    async ({ ref, ...target }) => ({
      content: content(await inspectAnnotationRegion(ref, target)),
    }),
  );
  const identifier = z.strictObject({ id: z.uuid() });
  register(
    "changeset-create",
    "Open an independent multi-image calibration batch pinned to the current model instructions hash.",
    z.strictObject({
      modelId: resourceIdSchema,
      title: z.string().trim().min(1).max(160),
    }),
    { readOnlyHint: false },
    async (a) => ({
      content: [textContent(await createChangeset(a.modelId, a.title, actor))],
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
    z.strictObject({ modelId: resourceIdSchema }),
    { readOnlyHint: true },
    async (a) => ({ content: [textContent(await listChangesets(a.modelId))] }),
  );
  register(
    "changeset-read",
    "Read a batch, per-op receipts (applied, pending, rejected, reverted, conflicts) and affected dataset/experiment memberships.",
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
      await decideChanges(a.id, actor, { kind: "submit" });
      return {
        content: [
          textContent(await snapshot((db) => changesetDetail(a.id, db))),
        ],
      };
    },
  );
  register(
    "annotation-pending",
    "List images in datasets and experiment observations waiting for AI annotation. Images with a run in progress come first with its progress; continue those with annotation-next. Then come images with incomplete canonical coverage and no AI proposal for their model, including images with partial local edits. The model must have annotation instructions. Pass modelId to list one model's images. Returns at most 100 images and the total.",
    z.strictObject({ modelId: resourceIdSchema.optional() }),
    { readOnlyHint: true },
    async (args) => ({
      content: [textContent(await pendingAnnotationsDetail(args.modelId))],
    }),
  );
  register(
    "annotation-find",
    "Find the image a person means by what they see: its filename, with or without the extension, or a link to the workbench page showing it. Returns each match's ref for the other tools, once per model, with the places it is seen: an experiment, unit and observation day, or a dataset. Several matches mean the name is shared; ask the person which place they mean.",
    z.strictObject({ image: z.string().min(1) }),
    { readOnlyHint: true },
    async (args) => ({
      content: [textContent({ images: await findImages(args.image) })],
    }),
  );
  register(
    "annotation-read",
    "Read how an image is currently annotated for a model: canonical review boxes, revisionId, complete status, AI proposal, detection (all in original image pixels), which layer the image reads by, and any active run progress. Start here before calibrating or starting a run.",
    z.strictObject({ ref: annotationRefSchema }),
    { readOnlyHint: true },
    async (args) => ({
      content: [textContent(await readAnnotationReading(args.ref))],
    }),
  );
  register(
    "annotation-start",
    "Start an annotation run for an image and model. input is the boxes to begin from: a complete list, the name of a reading annotation-read lists (review, proposal or detection), or null for none. scope limits the run to the regions touched by these source-pixel boxes; regions outside keep the input boxes, so scope needs input. An image has one run in progress at a time; when it already has one, continue it with annotation-next. Every completed sweep submits a changeset anchored to the canonical revision observed when the run started.",
    annotationRunRequestSchema,
    { readOnlyHint: false },
    async (args) => {
      const run = await createAnnotationRun(args);
      return { content: [textContent({ progress: run.progress })] };
    },
  );
  register(
    "annotation-next",
    "Get the next region of the image's run in progress, with progress. It returns the same region until that region is accepted, so the run continues from any conversation. Then view, preview and submit it, and repeat until annotation-submit reports the run succeeded.",
    z.strictObject({ ref: annotationRefSchema }),
    { readOnlyHint: true },
    async (args) => ({
      content: [textContent(await nextAnnotationTask(args.ref))],
    }),
  );
  register(
    "annotation-cancel",
    "Cancel the image's run in progress, discarding its accepted regions, to start again with another input or scope.",
    z.strictObject({ ref: annotationRefSchema }),
    { readOnlyHint: false, destructiveHint: true },
    async (args) => {
      await cancelAnnotationRun(args.ref);
      return { content: [textContent({ cancelled: true })] };
    },
  );
  register(
    "annotation-context",
    "Load the run's shared image overview, classes and rules. Reuse them for regions with the same contextId. Call at conversation start, when contextId changes, or after context loss.",
    annotationTaskSchema,
    { readOnlyHint: true },
    async (args) => ({
      content: content(await readAnnotationContext(args.taskId)),
    }),
  );
  register(
    "annotation-view",
    "View one region: CLEAN, optional INITIAL reference boxes, source geometry and contextId. Load annotation-context if its context is not already available. Follow that context's classes and rules.",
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

/**
 * The annotation MCP server: drawing boxes on images, region by region, for
 * the agents people connect.
 */
function buildServer({ authInfo }: McpRequestContext): McpServer {
  const server = new McpServer(
    { name: "seedbuddy-annotation", version: packageJson.version },
    {
      instructions:
        "Use the built-in MCP prompts calibrate-annotations (for targeted fixes via annotation-inspect and changeset-*) and annotate-initial (for full-area initial annotation via tiled annotation-start). Model classes and instructions returned by annotation-context and annotation-inspect are the sole authority for visual criteria. Coordinates differ by workflow: annotation-inspect and changeset-append use original image pixels { x, y, width, height }, whereas tiled annotation-preview uses 0-1000 [ymin, xmin, ymax, xmax] relative to CLEAN. Locate named images with annotation-find rather than asking for digests or model IDs, and inspect receipts with changeset-read after submitting or completing a sweep.",
    },
  );
  registerAnnotationTools(server, admittedAccount(authInfo));
  registerAnnotationPrompts(server);
  return server;
}

const annotationMcpHandler = createMcpHandler(buildServer, {
  legacy: "stateless",
});

/** The annotation server opens to an account's MCP clients and API keys. */
export async function serveAnnotationMcp(request: Request): Promise<Response> {
  return (
    guardMcpRequest(request) ??
    serveAuthorized("annotation", request, annotationMcpHandler)
  );
}
