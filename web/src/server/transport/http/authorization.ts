import { apiKeyPrincipal, bearerToken } from "../../auth/public";

export async function apiRequestAuthorization(
  pathname: string,
  request: Request,
): Promise<string | false | null> {
  if (!pathname.startsWith("/api/transfer/") || bearerToken(request) === null) {
    return null;
  }
  return (await apiKeyPrincipal(request, "transfer"))?.user ?? false;
}
