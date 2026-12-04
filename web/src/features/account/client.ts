import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

// oauthProviderClient forwards the URL's signed OAuth query on each request so MCP auth flows resume.
export const authClient = createAuthClient({
  plugins: [oauthProviderClient()],
});

export function continuation(data: unknown): string | null {
  if (
    data &&
    typeof data === "object" &&
    "redirect" in data &&
    data.redirect === true &&
    "url" in data &&
    typeof data.url === "string"
  ) {
    return data.url;
  }
  return null;
}
