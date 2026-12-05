import type { ApiScope } from "../../../domain/auth/integrations";
import { apiKeyPrincipal } from "../../auth/public";
import { apiResponse, httpFailure } from "./failure";
import { readSession } from "./session";

export async function scopedRequest(
  request: Request,
  scopes: readonly ApiScope[],
  handle: (actor: string) => Promise<Response>,
): Promise<Response> {
  return apiResponse(async () => {
    const actor = request.headers.has("authorization")
      ? (await apiKeyPrincipal(request, ...scopes))?.user
      : (await readSession(request.headers))?.id;
    if (!actor)
      return httpFailure("A session or scoped API key is required", 401);
    return handle(actor);
  });
}
