import { z } from "zod";

import {
  DATASET_ARCHIVE_LIMITS,
  entryKind,
  manifestEntryName,
} from "../../domain/corpus/archive-format";
import {
  type DatasetManifest,
  datasetManifestSchema,
  MAX_DATASET_MANIFEST_BYTES,
} from "../../domain/corpus/manifest";
import { imageDigestSchema } from "../../domain/images/schema";
import { importCorpusManifest } from "../../functions/corpus";
import { readStoredZip } from "../../lib/archive/zip";
import { parseHttpJson } from "../../lib/http/json";
import { m } from "../../paraglide/messages";

class DatasetArchiveError extends Error {}

export type ImportProgress =
  | { phase: "reading" }
  | {
      phase: "storing";
      manifest: DatasetManifest;
      stored: number;
    };

const storedImageSchema = z.strictObject({ digest: imageDigestSchema });

async function responseJson<T>(
  response: Response,
  schema: z.ZodType<T>,
): Promise<T> {
  try {
    return parseHttpJson(await response.text(), response.status, schema);
  } catch (error) {
    throw new DatasetArchiveError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

// Upload each image first and PUT the manifest last so a failed import never creates a partial dataset.
export async function importDatasetArchive(
  archive: Blob,
  model: string,
  onProgress: (progress: ImportProgress) => void,
) {
  onProgress({ phase: "reading" });
  let manifest: DatasetManifest | null = null;
  const expected = new Map<string, number>();
  const stored = new Set<string>();
  for await (const entry of readStoredZip(
    archive.stream(),
    DATASET_ARCHIVE_LIMITS,
  )) {
    const kind = entryKind(entry.name);
    if (!kind) {
      throw new DatasetArchiveError(
        m.corpus_archive_unexpected_entry({ entry: entry.name }),
      );
    }
    if (kind.kind === "manifest") {
      if (manifest) {
        throw new DatasetArchiveError(m.corpus_archive_multiple_manifests());
      }
      if (entry.bytes.byteLength > MAX_DATASET_MANIFEST_BYTES) {
        throw new DatasetArchiveError(
          m.corpus_archive_manifest_too_large({
            megabytes: MAX_DATASET_MANIFEST_BYTES / (1024 * 1024),
          }),
        );
      }
      let document: unknown;
      try {
        document = JSON.parse(new TextDecoder().decode(entry.bytes)) as unknown;
      } catch {
        throw new DatasetArchiveError(m.corpus_archive_manifest_not_json());
      }
      const parsed = datasetManifestSchema.safeParse(document);
      if (
        !parsed.success ||
        entry.name !== manifestEntryName(parsed.data.dataset)
      ) {
        throw new DatasetArchiveError(m.corpus_archive_manifest_invalid());
      }
      manifest = parsed.data;
      for (const image of manifest.images) {
        expected.set(image.digest, image.bytes);
      }
      if (manifest.model.id !== model)
        throw new DatasetArchiveError(
          m.corpus_wrong_model({ model: manifest.model.id }),
        );
      onProgress({ phase: "storing", manifest, stored: 0 });
      continue;
    }
    if (!manifest) {
      throw new DatasetArchiveError(m.corpus_archive_manifest_first());
    }
    const expectedBytes = expected.get(kind.digest);
    if (expectedBytes === undefined) {
      throw new DatasetArchiveError(
        m.corpus_archive_image_unnamed({ digest: kind.digest }),
      );
    }
    if (stored.has(kind.digest)) {
      throw new DatasetArchiveError(
        m.corpus_archive_image_duplicate({ digest: kind.digest }),
      );
    }
    if (entry.bytes.byteLength !== expectedBytes) {
      throw new DatasetArchiveError(
        m.corpus_archive_image_size({ digest: kind.digest }),
      );
    }
    const response = await fetch(`/api/transfer/images/${kind.digest}`, {
      method: "PUT",
      headers: { "content-type": "image/avif" },
      body: entry.bytes,
      redirect: "error",
    });
    const accepted = await responseJson(response, storedImageSchema);
    if (accepted.digest !== kind.digest) {
      throw new DatasetArchiveError(m.corpus_archive_image_mismatch());
    }
    stored.add(kind.digest);
    onProgress({ phase: "storing", manifest, stored: stored.size });
  }
  if (!manifest) throw new DatasetArchiveError(m.corpus_archive_no_manifest());
  const missing = [...expected.keys()].filter((digest) => !stored.has(digest));
  if (missing.length > 0) {
    throw new DatasetArchiveError(
      m.corpus_archive_images_missing({ count: missing.length }),
    );
  }
  return importCorpusManifest({ data: manifest });
}
