import { expect, test } from "bun:test";

import { CORPUS_ARCHIVE_LIMITS } from "../../domain/corpus/archive-format";
import { corpusManifestSchema } from "../../domain/corpus/manifest";
import { readStoredZip } from "../../lib/archive/zip";
import { imageBlobKey } from "../images/keys";
import { requireBlob } from "../infra/blobs/store";
import { reviewedCorpus } from "../testing/corpus";
import { corpusArchive } from "./archive";

test("an archive holds the manifest first and then every image by digest", async () => {
  const seeded = await reviewedCorpus("archive-set", ["ar-a", "ar-b"]);
  const archived = await corpusArchive(seeded.version.modelId, seeded.tag.id);
  expect(archived.modelId).toBe(seeded.version.modelId);
  expect(archived.tag).toBe("archive-set");
  const entries = [];
  for await (const entry of readStoredZip(
    archived.archive,
    CORPUS_ARCHIVE_LIMITS,
  )) {
    entries.push(entry);
  }

  expect(entries[0]?.name).toBe(
    `corpora/${seeded.version.modelId}/tags/archive-set.json`,
  );
  const manifest = corpusManifestSchema.parse(
    JSON.parse(new TextDecoder().decode(entries[0]!.bytes)),
  );
  expect(manifest.images.map((image) => image.digest)).toEqual(seeded.digests);
  expect(entries.slice(1).map((entry) => entry.name)).toEqual(
    seeded.digests.map((digest) => `blobs/${digest.slice(0, 2)}/${digest}`),
  );
  for (const [index, digest] of seeded.digests.entries()) {
    expect(entries[index + 1]!.bytes).toEqual(
      new Uint8Array(await requireBlob(imageBlobKey(digest))),
    );
  }
  expect(manifest.tag).toBe(seeded.tag.name);
  await expect(corpusArchive(crypto.randomUUID())).rejects.toThrow(
    /Unknown model/,
  );
});
