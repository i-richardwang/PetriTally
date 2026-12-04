import { and, desc, eq, gt, isNull } from "drizzle-orm";

import { McpClientNotFoundError } from "../../domain/auth/errors";
import {
  MCP_SERVERS,
  type McpClient,
  mcpClientSchema,
} from "../../domain/auth/integrations";
import { database, operationTime, transaction } from "../infra/db/client";
import {
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
} from "../infra/db/schema";
import { deploymentEndpoint } from "../infra/deployment";

/** Combines latest consent resources with active refresh-token grants, since consent only stores the most recent approval. */
export async function listMcpClients(user: string): Promise<McpClient[]> {
  const db = await database();
  const rows = await db
    .select({
      id: oauthConsents.id,
      clientId: oauthConsents.clientId,
      name: oauthClients.name,
      resources: oauthConsents.resources,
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
      resources: oauthRefreshTokens.resources,
    })
    .from(oauthRefreshTokens)
    .where(
      and(
        eq(oauthRefreshTokens.userId, user),
        isNull(oauthRefreshTokens.revoked),
        gt(oauthRefreshTokens.expiresAt, await operationTime(db)),
      ),
    );
  const { mcpResources } = deploymentEndpoint();
  const servers = (clientId: string, consented: string[] | null) => {
    const resources = new Set([
      ...(consented ?? []),
      ...grants
        .filter((grant) => grant.clientId === clientId)
        .flatMap((grant) => grant.resources ?? []),
    ]);
    return MCP_SERVERS.filter((name) => resources.has(mcpResources[name]));
  };
  return rows.map((row) =>
    mcpClientSchema.parse({
      id: row.id,
      clientId: row.clientId,
      name: row.name ?? row.clientId,
      servers: servers(row.clientId, row.resources),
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
