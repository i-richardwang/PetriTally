import {
  blobEntryName,
  manifestEntryName,
} from "../../domain/corpus/archive-format";
import { encodeCorpusManifest } from "../../domain/corpus/manifest";
import { storedZip } from "../../lib/archive/zip";
import { imageBlobKey } from "../images/public";
import { requireBlob } from "../infra/blobs/store";
import { corpusManifest } from "./transfer";

/** Streams the manifest followed by each image one at a time to bound memory usage. */
export async function corpusArchive(modelId: string, tagId?: string) {
  const manifest = await corpusManifest(modelId, tagId);
  const manifestBytes = encodeCorpusManifest(manifest);
  const archive = storedZip(
    (async function* () {
      yield {
        name: manifestEntryName(manifest.model.id, manifest.tag),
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
  return { modelId: manifest.model.id, tag: manifest.tag, archive };
}
