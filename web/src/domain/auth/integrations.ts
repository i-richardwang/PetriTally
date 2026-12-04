import { z } from "zod";

import { timestampSchema } from "../time";

export const MCP_SERVERS = ["experiments", "annotation"] as const;
export type McpServerName = (typeof MCP_SERVERS)[number];

export const API_SCOPES = [...MCP_SERVERS, "transfer"] as const;
export type ApiScope = (typeof API_SCOPES)[number];
const apiScopeSchema = z.enum(API_SCOPES);

export interface Principal {
  user: string;
  client: string;
}

export const API_KEY_PREFIX = "vf_";

const apiKeyNameSchema = z.string().trim().min(1).max(64);

export const apiKeySchema = z.strictObject({
  id: z.string(),
  name: apiKeyNameSchema,
  // Leading characters of the secret, used to distinguish keys.
  start: z.string(),
  scopes: z.array(apiScopeSchema),
  createdAt: timestampSchema,
  expiresAt: timestampSchema.nullable(),
  lastUsedAt: timestampSchema.nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;

export const issuedApiKeySchema = apiKeySchema.extend({ secret: z.string() });
export type IssuedApiKey = z.infer<typeof issuedApiKeySchema>;

export const MAX_API_KEY_DAYS = 365;

export const apiKeyRequestSchema = z.strictObject({
  name: apiKeyNameSchema,
  scopes: z.array(apiScopeSchema).min(1),
  expiresInDays: z.number().int().min(1).max(MAX_API_KEY_DAYS).nullable(),
});
export type ApiKeyCreate = z.infer<typeof apiKeyRequestSchema>;

export const apiKeyRefSchema = z.strictObject({ key: z.string() });

export function scopePermissions(
  scopes: readonly ApiScope[],
): Partial<Record<ApiScope, string[]>> {
  const permissions: Partial<Record<ApiScope, string[]>> = {};
  for (const scope of scopes) permissions[scope] = ["access"];
  return permissions;
}

export function permissionScopes(permissions: unknown): ApiScope[] {
  if (!permissions || typeof permissions !== "object") return [];
  return API_SCOPES.filter((scope) => {
    const actions = (permissions as Record<string, unknown>)[scope];
    return Array.isArray(actions) && actions.includes("access");
  });
}

export const mcpClientSchema = z.strictObject({
  // Consent record ID; revoking it disconnects the client.
  id: z.string(),
  clientId: z.string(),
  name: z.string(),
  servers: z.array(z.enum(MCP_SERVERS)),
  grantedAt: timestampSchema,
  lastGrantedAt: timestampSchema,
});
export type McpClient = z.infer<typeof mcpClientSchema>;

export const mcpClientRefSchema = z.strictObject({ client: z.string() });
