import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  apiKeyRefSchema,
  apiKeyRequestSchema,
  mcpClientRefSchema,
} from "../domain/auth/integrations";
import type { IntegrationsDetail } from "../domain/auth/read-model";
import {
  disconnectMcpClient,
  issueApiKey,
  listApiKeys,
  listMcpClients,
  oauthClientInfo,
  revokeApiKey,
} from "../server/auth/public";
import { deploymentEndpoint } from "../server/infra/deployment";
import { requireAccount } from "./access";

export const getIntegrations = createServerFn({ method: "GET" }).handler(
  async (): Promise<IntegrationsDetail> => {
    const user = (await requireAccount()).id;
    const [apiKeys, mcpClients] = await Promise.all([
      listApiKeys(user),
      listMcpClients(user),
    ]);
    return {
      apiKeys,
      mcpClients,
      mcpUrl: deploymentEndpoint().mcpResource,
    };
  },
);

export const createApiKey = createServerFn({ method: "POST" })
  .validator(apiKeyRequestSchema)
  .handler(async ({ data }) => issueApiKey((await requireAccount()).id, data));

export const removeApiKey = createServerFn({ method: "POST" })
  .validator(apiKeyRefSchema)
  .handler(async ({ data }) =>
    revokeApiKey((await requireAccount()).id, data.key),
  );

export const removeMcpClient = createServerFn({ method: "POST" })
  .validator(mcpClientRefSchema)
  .handler(async ({ data }) =>
    disconnectMcpClient((await requireAccount()).id, data.client),
  );

export const getOAuthClient = createServerFn({ method: "GET" })
  .validator(
    z.strictObject({
      clientId: z.string(),
      scopes: z.array(z.string()).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const client = await oauthClientInfo(data.clientId, data.scopes);
    if (!client) throw notFound();
    return client;
  });
