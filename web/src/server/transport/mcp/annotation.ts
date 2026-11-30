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
  inspectRegion,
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
    "Inspect a local ROI, points or canonical box IDs with source-pixel CLEAN and numbered overlays. Use the returned revisionId to append local changes.",
    inspectionTargetSchema.safeExtend({ ref: annotationRefSchema }),
    { readOnlyHint: true },
    async ({ ref, ...target }) => {
      const { crop, boxes, revisionId, classes, instructions, clean, before } =
        await inspectRegion(ref, target);
      return {
        content: [
          textContent({ crop, boxes, revisionId, classes, instructions }),
          ...content([
            { kind: "image", bytes: clean },
            { kind: "image", bytes: before },
          ]),
        ],
      };
    },
  );
  const identifier = z.strictObject({ id: z.uuid() });
  register(
    "changeset-create",
    "Open an independent multi-image batch under the current model instructions.",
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
    "Append source-pixel semantic operations against the observed revision. A local inspection has partial coverage.",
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
    "Read a batch, per-op receipts and affected memberships.",
    identifier,
    { readOnlyHint: true },
    async (a) => ({
      content: [textContent(await snapshot((db) => changesetDetail(a.id, db)))],
    }),
  );
  register(
    "changeset-submit",
    "Freeze a batch. Eligible operations may apply under a pre-existing workbench grant.",
    identifier,
    { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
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
    "Read how an image is currently annotated for a model: the reviewer's boxes, the AI proposal and the detection, in source pixels, which of them the image reads by, and the run in progress with its progress. Start here before starting or continuing a run.",
    z.strictObject({ ref: annotationRefSchema }),
    { readOnlyHint: true },
    async (args) => ({
      content: [textContent(await readAnnotationReading(args.ref))],
    }),
  );
  register(
    "annotation-start",
    "Start an annotation run for an image and model. input is the boxes to begin from: a complete list, the name of a reading annotation-read lists (review, proposal or detection), or null for none. scope limits the run to the regions touched by these source-pixel boxes; regions outside keep the input boxes, so scope needs input. An image has one run in progress at a time; when it already has one, continue it with annotation-next. Completing a sweep over an empty canonical base submits a changeset and returns its ID. A sweep refitting existing canonical boxes leaves a proposal for confirmation in the image workbench.",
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
        "For targeted calibration use annotation-inspect and changeset-create, append and submit. For a cold start draw boxes region by region. When a person names an image by its filename or a page link, find it with annotation-find; never ask them for a digest or model id, and when several places match, ask which one by its experiment, unit and day or its dataset. Otherwise find images waiting for annotation with annotation-pending, read one with annotation-read, start or continue its run with annotation-start and annotation-next, then load annotation-context once per conversation and view, preview and submit each region until the run succeeds. Reuse context only while its contextId is unchanged and available; reload after context loss. When the run returns a changeset ID, inspect its operation receipts.",
    },
  );
  registerAnnotationTools(server, admittedAccount(authInfo));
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
