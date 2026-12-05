import { CANONICAL_IMAGE_MEDIA_TYPE } from "../../../domain/images/canonical";
import { imageDigestSchema } from "../../../domain/images/schema";
import { imageBlobKey, openImagePreview } from "../../images/public";
import { type OpenBlob, openBlob } from "../../infra/blobs/store";
import { httpFailure } from "./failure";

export function imageResponse(digest: unknown): Promise<Response> {
  return served(digest, (image) => openBlob(imageBlobKey(image)));
}

export function imagePreviewResponse(digest: unknown): Promise<Response> {
  return served(digest, openImagePreview);
}

async function served(
  digest: unknown,
  open: (digest: string) => Promise<OpenBlob | null>,
): Promise<Response> {
  const parsed = imageDigestSchema.safeParse(digest);
  if (!parsed.success) return httpFailure("Not found", 404);
  const blob = await open(parsed.data);
  if (!blob) return httpFailure("Not found", 404);
  return new Response(blob.stream, {
    headers: {
      "Content-Type": CANONICAL_IMAGE_MEDIA_TYPE,
      "Content-Length": String(blob.size),
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
