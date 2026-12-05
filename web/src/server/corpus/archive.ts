import {
  blobEntryName,
  manifestEntryName,
} from "../../domain/corpus/archive-format";
import { encodeDatasetManifest } from "../../domain/corpus/manifest";
import { storedZip } from "../../lib/archive/zip";
import { imageBlobKey } from "../images/public";
import { requireBlob } from "../infra/blobs/store";
import { corpusManifest } from "./transfer";

/** Streams the manifest followed by each image one at a time to bound memory usage. */
export async function corpusArchive(
  modelId: string,
  tagId?: string,
): Promise<{ name: string; archive: ReadableStream<Uint8Array> }> {
  const manifest = await corpusManifest(modelId, tagId);
  const manifestBytes = encodeDatasetManifest(manifest);
  const archive = storedZip(
    (async function* () {
      yield {
        name: manifestEntryName(manifest.dataset),
        bytes: manifestBytes,
      };
      for (const image of manifest.images) {
        yield {
          name: blobEntryName(image.digest),
          bytes: await requireBlob(imageBlobKey(image.digest)),
        };
      }
    })(),
  );
  return { name: manifest.dataset, archive };
}
