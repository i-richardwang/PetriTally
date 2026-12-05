import {
  DatasetImportInvalidError,
  DatasetManifestTooLargeError,
  TagConflictError,
} from "../../../domain/corpus/errors";
import {
  datasetManifestSchema,
  encodeDatasetManifest,
  MAX_DATASET_MANIFEST_BYTES,
} from "../../../domain/corpus/manifest";
import { ModelNotFoundError } from "../../../domain/models/errors";
import { importDataset, readDatasetManifest } from "../../corpus/public";
import { exactLengthBody, uploadFailure } from "./upload-body";

async function manifestBody(request: Request): Promise<unknown | Response> {
  const bytes = await exactLengthBody(request, MAX_DATASET_MANIFEST_BYTES);
  if (bytes instanceof Response) return bytes;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return uploadFailure("The body is not JSON", 400);
  }
}

export async function serveDatasetManifest(name: string): Promise<Response> {
  try {
    const manifest = await readDatasetManifest(name);
    if (!manifest) return new Response("Not found", { status: 404 });
    return new Response(encodeDatasetManifest(manifest), {
      headers: { "content-type": "application/json" },
    });
  } catch (error) {
    if (error instanceof TagConflictError)
      return uploadFailure(error.message, 409);
    if (error instanceof DatasetManifestTooLargeError) {
      return uploadFailure(error.message, 422);
    }
    throw error;
  }
}

export async function serveDatasetImport(
  name: string,
  request: Request,
): Promise<Response> {
  const body = await manifestBody(request);
  if (body instanceof Response) return body;
  const parsed = datasetManifestSchema.safeParse(body);
  if (!parsed.success) {
    return uploadFailure(
      `Not a dataset manifest: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".")} ${issue.message}`)
        .join("; ")}`,
      400,
    );
  }
  if (parsed.data.dataset !== name) {
    return uploadFailure("The manifest describes another dataset", 400);
  }
  try {
    const dataset = await importDataset(parsed.data, true);
    return Response.json({ dataset }, { status: 201 });
  } catch (error) {
    if (error instanceof ModelNotFoundError)
      return uploadFailure(error.message, 404);
    if (
      error instanceof DatasetImportInvalidError ||
      error instanceof TagConflictError
    ) {
      return uploadFailure(error.message, 409);
    }
    throw error;
  }
}
