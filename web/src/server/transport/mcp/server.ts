import {
  createMcpHandler,
  type McpRequestContext,
  McpServer,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";

import packageJson from "../../../../package.json";
import {
  type AgentOperation,
  agentOperations,
  executeAgentOperation,
} from "../../agent/public";
import { admittedAccount, guardMcpRequest, serveAuthorized } from "./access";
import { registerAnnotationTools } from "./annotation";
import { mcpErrorContent } from "./errors";

function toolAnnotations(operation: AgentOperation): ToolAnnotations {
  return operation.kind === "query"
    ? { readOnlyHint: true, openWorldHint: false }
    : { destructiveHint: operation.destructive, openWorldHint: false };
}

function buildServer({ authInfo }: McpRequestContext): McpServer {
  const user = admittedAccount(authInfo);
  const scopes = authInfo?.scopes ?? [];
  const annotation = scopes.includes("annotation");
  const server = new McpServer(
    {
      name: "seedbuddy",
      version: packageJson.version,
    },
    annotation
      ? {
          instructions:
            "Use the built-in MCP prompts calibrate-annotations (for targeted fixes via annotation-inspect and changeset-*) and annotate-initial (for full-area initial annotation via tiled annotation-start). Model classes and instructions returned by annotation-context and annotation-inspect are the sole authority for visual criteria. Coordinates differ by workflow: annotation-inspect and changeset-append use original image pixels { x, y, width, height }, whereas tiled annotation-preview uses 0-1000 [ymin, xmin, ymax, xmax] relative to CLEAN. Locate named images with find-images rather than asking for digests or model IDs, and inspect receipts with changeset-read after submitting or completing a sweep.",
        }
      : {},
  );
  if (annotation) registerAnnotationTools(server, user);
  for (const operation of agentOperations.values()) {
    if (!operation.scopes.some((scope) => scopes.includes(scope))) continue;
    server.registerTool(
      operation.name,
      {
        description: operation.description,
        inputSchema: operation.input,
        outputSchema: operation.output,
        annotations: toolAnnotations(operation),
      },
      async (args) => {
        const outcome = await executeAgentOperation(operation.name, args, user);
        if (!outcome.ok) {
          return mcpErrorContent(outcome);
        }
        return {
          content: [{ type: "text", text: JSON.stringify(outcome.output) }],
          structuredContent: outcome.output,
        };
      },
    );
  }
  return server;
}

const mcpHandler = createMcpHandler(buildServer, {
  legacy: "stateless",
});

export async function serveMcp(request: Request): Promise<Response> {
  return guardMcpRequest(request) ?? serveAuthorized(request, mcpHandler);
}
