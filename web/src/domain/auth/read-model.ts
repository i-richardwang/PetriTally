import type { ApiKey, McpClient } from "./integrations";

export interface IntegrationsDetail {
  apiKeys: ApiKey[];
  mcpClients: McpClient[];
  mcpUrl: string;
}
