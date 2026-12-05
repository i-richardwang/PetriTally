import { and, desc, eq, gt, isNull } from "drizzle-orm";

import { McpClientNotFoundError } from "../../domain/auth/errors";
import {
  API_SCOPES,
  type McpClient,
  mcpClientSchema,
} from "../../domain/auth/integrations";
import { database, operationTime, transaction } from "../infra/db/client";
import {
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
} from "../infra/db/schema";

/** Combines latest consent scopes with active refresh-token grants, since consent only stores the most recent approval. */
export async function listMcpClients(user: string): Promise<McpClient[]> {
  const db = await database();
  const rows = await db
    .select({
      id: oauthConsents.id,
      clientId: oauthConsents.clientId,
      name: oauthClients.name,
      scopes: oauthConsents.scopes,
      createdAt: oauthConsents.createdAt,
      updatedAt: oauthConsents.updatedAt,
    })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .where(eq(oauthConsents.userId, user))
    .orderBy(desc(oauthConsents.updatedAt));
  const grants = await db
    .select({
      clientId: oauthRefreshTokens.clientId,
      scopes: oauthRefreshTokens.scopes,
    })
    .from(oauthRefreshTokens)
    .where(
      and(
        eq(oauthRefreshTokens.userId, user),
        isNull(oauthRefreshTokens.revoked),
        gt(oauthRefreshTokens.expiresAt, await operationTime(db)),
      ),
    );
  const scopes = (clientId: string, consented: string[] | null) => {
    const granted = new Set([
      ...(consented ?? []),
      ...grants
        .filter((grant) => grant.clientId === clientId)
        .flatMap((grant) => grant.scopes ?? []),
    ]);
    return API_SCOPES.filter((name) => granted.has(name));
  };
  return rows.map((row) =>
    mcpClientSchema.parse({
      id: row.id,
      clientId: row.clientId,
      name: row.name ?? row.clientId,
      scopes: scopes(row.clientId, row.scopes),
      grantedAt: row.createdAt.toISOString(),
      lastGrantedAt: row.updatedAt.toISOString(),
    }),
  );
}

export async function disconnectMcpClient(
  user: string,
  id: string,
): Promise<void> {
  await transaction(async (db) => {
    const [consent] = await db
      .delete(oauthConsents)
      .where(and(eq(oauthConsents.id, id), eq(oauthConsents.userId, user)))
      .returning({ clientId: oauthConsents.clientId });
    if (!consent) {
      throw new McpClientNotFoundError(`Unknown MCP client: ${id}`);
    }
    const now = await operationTime(db);
    await db
      .update(oauthRefreshTokens)
      .set({ revoked: now })
      .where(
        and(
          eq(oauthRefreshTokens.userId, user),
          eq(oauthRefreshTokens.clientId, consent.clientId),
          isNull(oauthRefreshTokens.revoked),
        ),
      );
  });
}

/** Authorization resolves and stores dynamic and CIMD clients before redirecting to consent. */
export async function oauthClientInfo(
  clientId: string,
  requestedScopes?: string[],
) {
  const [client] = await (
    await database()
  )
    .select({
      name: oauthClients.name,
      uri: oauthClients.uri,
      scopes: oauthClients.scopes,
    })
    .from(oauthClients)
    .where(
      and(
        eq(oauthClients.clientId, clientId),
        eq(oauthClients.disabled, false),
      ),
    );
  if (!client) return null;
  const requested = requestedScopes ?? client.scopes ?? API_SCOPES;
  return {
    name: client.name ?? clientId,
    uri: client.uri,
    scopes: API_SCOPES.filter((scope) => requested.includes(scope)),
  };
}
