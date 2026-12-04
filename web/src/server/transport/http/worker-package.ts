import type { WorkerPackage } from "../../workers/public";

// Wheel filename stays constant across releases, so revalidate via content-digest ETag.
export function workerPackageResponse(
  shipped: WorkerPackage | null,
  filename: string,
  request: Request,
): Response {
  if (shipped?.filename !== filename)
    return new Response("No such worker package", { status: 404 });
  const headers = {
    "Cache-Control": "no-cache",
    ETag: `"${shipped.digest}"`,
  };
  if (request.headers.get("If-None-Match") === headers.ETag)
    return new Response(null, { status: 304, headers });
  return new Response(shipped.content, {
    headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(shipped.content.byteLength),
    },
  });
}

export function workerPackageDescription(
  shipped: WorkerPackage | null,
): Response {
  if (!shipped) return new Response("No worker package", { status: 404 });
  const { content: _content, ...description } = shipped;
  return Response.json(description, {
    headers: { "Cache-Control": "no-cache" },
  });
}
