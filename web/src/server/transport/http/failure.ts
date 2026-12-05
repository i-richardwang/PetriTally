const codes: Record<number, string> = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  426: "upgrade_required",
};

export function httpFailure(
  message: string,
  status: number,
  headers?: HeadersInit,
): Response {
  const code =
    codes[status] ?? (status >= 500 ? "internal_error" : "invalid_request");
  return Response.json({ error: { code, message } }, { status, headers });
}

export async function apiResponse(
  handle: () => Promise<Response>,
): Promise<Response> {
  try {
    return await handle();
  } catch (error) {
    console.error("API request failed", error);
    return httpFailure("Internal error", 500);
  }
}
