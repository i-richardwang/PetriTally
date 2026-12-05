import type { JWTPayload } from "better-auth";
import { and, eq, gt } from "drizzle-orm";

import { API_SCOPES, type Principal } from "../../domain/auth/integrations";
import { database, operationTime } from "../infra/db/client";
import {
  oauthClients,
  oauthConsents,
  sessions,
  users,
} from "../infra/db/schema";

function stringClaim(claims: JWTPayload, name: string): string | null {
  const value = claims[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function mcpClientId(claims: JWTPayload): string | null {
  return stringClaim(claims, "client_id") ?? stringClaim(claims, "azp");
}

/** Verifies that the JWT's user, OAuth client, consent, and backing browser session are all still active. */
export async function mcpClientPrincipal(
  claims: JWTPayload,
): Promise<Principal | null> {
  const userId = stringClaim(claims, "sub");
  const clientId = mcpClientId(claims);
  if (!userId || !clientId) return null;

  const db = await database();
  const [authorization] = await db
    .select({
      banned: users.banned,
      clientDisabled: oauthClients.disabled,
    })
    .from(oauthConsents)
    .innerJoin(users, eq(users.id, oauthConsents.userId))
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .where(
      and(
        eq(oauthConsents.userId, userId),
        eq(oauthConsents.clientId, clientId),
      ),
    );
  if (!authorization || authorization.banned || authorization.clientDisabled) {
    return null;
  }

  const sessionId = stringClaim(claims, "sid");
  if (!sessionId) return null;
  const [session] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, sessionId),
        eq(sessions.userId, userId),
        gt(sessions.expiresAt, await operationTime(db)),
      ),
    );
  const granted = stringClaim(claims, "scope")?.split(" ") ?? [];
  const scopes = API_SCOPES.filter((scope) => granted.includes(scope));
  return session && scopes.length
    ? { user: userId, client: clientId, scopes }
    : null;
}
