import { requireMcpAuth } from "@better-auth/mcp";
import {
  type AuthInfo,
  bearerAuthChallengeResponse,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  type McpHttpHandler,
  OAuthError,
  OAuthErrorCode,
  originValidationResponse,
} from "@modelcontextprotocol/server";

import {
  API_KEY_PREFIX,
  type McpServerName,
  type Principal,
} from "../../../domain/auth/integrations";
import {
  apiKeyPrincipal,
  auth,
  bearerToken,
  mcpClientPrincipal,
} from "../../auth/public";
import { deploymentEndpoint } from "../../infra/deployment";

// Validate Host and Origin against localhost and the deployment origin (DNS rebinding / CSRF guard).
export function guardMcpRequest(request: Request): Response | null {
  const deployment = deploymentEndpoint();
  return (
    hostHeaderValidationResponse(request, [
      ...localhostAllowedHostnames(),
      deployment.hostname,
    ]) ??
    originValidationResponse(request, [
      ...localhostAllowedOrigins(),
      deployment.hostname,
    ]) ??
    null
  );
}

// Stateless MCP accepts POST only; run after auth so unauthenticated callers still receive the RFC 9728 challenge.
function rejectUnsupportedMcpMethod(request: Request): Response | null {
  return request.method === "POST"
    ? null
    : new Response(null, {
        status: 405,
        headers: { Allow: "POST", "Cache-Control": "no-store" },
      });
}

const METADATA_PATH = "/.well-known/oauth-protected-resource";

// Handles both Bearer and DPoP Authorization schemes after token verification.
function verifiedAccessToken(verified: Request): string {
  const [, token] = (verified.headers.get("authorization") ?? "")
    .trim()
    .split(/\s+/);
  if (!token) throw new Error("A verified request presents an access token");
  return token;
}

export function admittedAccount(authInfo: AuthInfo | undefined): string {
  const user = authInfo?.extra?.user;
  if (typeof user !== "string")
    throw new Error("An MCP server serves admitted requests only");
  return user;
}

export async function serveAuthorized(
  server: McpServerName,
  request: Request,
  handler: Pick<McpHttpHandler, "fetch">,
): Promise<Response> {
  const deployment = deploymentEndpoint();
  const resource = deployment.mcpResources[server];
  const refuse = (message: string): Response =>
    bearerAuthChallengeResponse(
      new OAuthError(OAuthErrorCode.InvalidToken, message),
      {
        resourceMetadataUrl: `${deployment.origin}${METADATA_PATH}${new URL(resource).pathname}`,
      },
    );
  const admit = async (
    accepted: Request,
    principal: Principal | null,
    credential: Pick<AuthInfo, "token" | "scopes">,
    refusal: string,
  ): Promise<Response> => {
    if (principal === null) return refuse(refusal);
    return (
      rejectUnsupportedMcpMethod(accepted) ??
      handler.fetch(accepted, {
        authInfo: {
          ...credential,
          clientId: principal.client,
          extra: { user: principal.user },
        },
      })
    );
  };

  const key = bearerToken(request);
  if (key?.startsWith(API_KEY_PREFIX)) {
    return admit(
      request,
      await apiKeyPrincipal(request, server),
      { token: key, scopes: [server] },
      "The API key is not active or does not open this MCP server",
    );
  }
  return requireMcpAuth(
    await auth(),
    async (accepted, claims) =>
      admit(
        accepted,
        await mcpClientPrincipal(claims),
        {
          token: verifiedAccessToken(accepted),
          scopes:
            typeof claims.scope === "string" ? claims.scope.split(" ") : [],
        },
        "The account or MCP authorization is no longer active",
      ),
    { resource },
  )(request);
}

// Better Auth only publishes RFC 9728 metadata for the experiments resource; rewrite `resource` for annotation.
export async function annotationResourceMetadata(
  request: Request,
): Promise<Response | null> {
  const { origin, mcpResources } = deploymentEndpoint();
  const annotation = new URL(mcpResources.annotation);
  if (
    new URL(request.url).pathname !== `${METADATA_PATH}${annotation.pathname}`
  )
    return null;
  const experiments = await (
    await auth()
  ).handler(
    new Request(
      `${origin}${METADATA_PATH}${new URL(mcpResources.experiments).pathname}`,
    ),
  );
  if (!experiments.ok) return experiments;
  const metadata = (await experiments.json()) as Record<string, unknown>;
  const headers = new Headers(experiments.headers);
  headers.delete("content-length");
  return new Response(
    request.method === "HEAD"
      ? null
      : JSON.stringify({ ...metadata, resource: mcpResources.annotation }),
    { headers },
  );
}
