import { and, desc, eq } from "drizzle-orm";

import { ApiKeyNotFoundError } from "../../domain/auth/errors";
import {
  type ApiKey,
  type ApiKeyCreate,
  type ApiScope,
  apiKeySchema,
  type IssuedApiKey,
  issuedApiKeySchema,
  type Principal,
  permissionScopes,
  scopePermissions,
} from "../../domain/auth/integrations";
import { database } from "../infra/db/client";
import { apiKeys, users } from "../infra/db/schema";
import { bearerToken } from "./bearer";
import { auth } from "./service";

const DAY_SECONDS = 24 * 60 * 60;

function parsePermissions(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function toApiKey(row: {
  id: string;
  name: string | null;
  start: string | null;
  permissions: unknown;
  createdAt: Date;
  expiresAt: Date | null;
  lastRequest: Date | null;
}): ApiKey {
  return apiKeySchema.parse({
    id: row.id,
    name: row.name,
    start: row.start ?? "",
    scopes: permissionScopes(parsePermissions(row.permissions)),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastRequest?.toISOString() ?? null,
  });
}

export async function listApiKeys(user: string): Promise<ApiKey[]> {
  const rows = await (
    await database()
  )
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.referenceId, user))
    .orderBy(desc(apiKeys.createdAt));
  return rows.map(toApiKey);
}

/** Issued via Better Auth so secret hashing matches its verifier; the returned secret is not recoverable. */
export async function issueApiKey(
  user: string,
  input: ApiKeyCreate,
): Promise<IssuedApiKey> {
  const created = await (
    await auth()
  ).api.createApiKey({
    body: {
      userId: user,
      name: input.name,
      permissions: scopePermissions(input.scopes),
      ...(input.expiresInDays === null
        ? {}
        : { expiresIn: input.expiresInDays * DAY_SECONDS }),
    },
  });
  return issuedApiKeySchema.parse({
    ...toApiKey(created),
    secret: created.key,
  });
}

export async function revokeApiKey(user: string, id: string): Promise<void> {
  const deleted = await (
    await database()
  )
    .delete(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.referenceId, user)))
    .returning({ id: apiKeys.id });
  if (deleted.length === 0) {
    throw new ApiKeyNotFoundError(`Unknown API key: ${id}`);
  }
}

export async function apiKeyPrincipal(
  request: Request,
  ...required: ApiScope[]
): Promise<Principal | null> {
  const secret = bearerToken(request);
  if (!secret) return null;
  const verdict = await (
    await auth()
  ).api.verifyApiKey({
    body: { key: secret },
  });
  if (!verdict.valid || !verdict.key) return null;
  const scopes = permissionScopes(parsePermissions(verdict.key.permissions));
  if (
    !scopes.length ||
    (required.length && !required.some((scope) => scopes.includes(scope)))
  )
    return null;
  const [owner] = await (
    await database()
  )
    .select({ id: users.id, banned: users.banned })
    .from(users)
    .where(eq(users.id, verdict.key.referenceId));
  return owner && !owner.banned
    ? { user: owner.id, client: verdict.key.id, scopes }
    : null;
}
