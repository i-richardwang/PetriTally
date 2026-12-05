import { expect, spyOn, test } from "bun:test";

import {
  blobEntryName,
  manifestEntryName,
} from "../../domain/corpus/archive-format";
import type { DatasetManifest } from "../../domain/corpus/manifest";
import { type ArchiveEntry, storedZip } from "../../lib/archive/zip";
import { importDatasetArchive } from "./import-archive";

const DIGEST = "a".repeat(64);

function manifest(images: DatasetManifest["images"]): DatasetManifest {
  return {
    schemaVersion: 1,
    dataset: "archive-test",
    model: {
      id: "seed-detector",
      classes: ["ungerminated", "germinated"],
      area: "image",
    },
    images,
  };
}

function manifestEntry(document: DatasetManifest): ArchiveEntry {
  return {
    name: manifestEntryName(document.dataset),
    bytes: new TextEncoder().encode(JSON.stringify(document)),
  };
}

async function archive(entries: ArchiveEntry[]): Promise<Blob> {
  return new Response(storedZip(entries)).blob();
}

test("an archive contains only protocol entries", async () => {
  await expect(
    importDatasetArchive(
      await archive([{ name: "notes.txt", bytes: new Uint8Array([1]) }]),
      "seed-detector",
      () => {},
    ),
  ).rejects.toThrow("Unexpected archive entry: notes.txt");
});

test("an archive cannot carry an image absent from its manifest", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 404 }),
  );
  try {
    await expect(
      importDatasetArchive(
        await archive([
          manifestEntry(manifest([])),
          { name: blobEntryName(DIGEST), bytes: new Uint8Array([1]) },
        ]),
        "seed-detector",
        () => {},
      ),
    ).rejects.toThrow(`The manifest does not name image ${DIGEST}`);
  } finally {
    request.mockRestore();
  }
});

test("an archive contains each declared image exactly once", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({ digest: DIGEST }),
  );
  const image = {
    digest: DIGEST,
    width: 1,
    height: 1,
    filename: "seed.avif",
    bytes: 1,
    split: null,
    coverage: null,
    detection: null,
    annotation: null,
    unclear: false,
  };
  try {
    await expect(
      importDatasetArchive(
        await archive([
          manifestEntry(manifest([image])),
          { name: blobEntryName(DIGEST), bytes: new Uint8Array([1]) },
          { name: blobEntryName(DIGEST), bytes: new Uint8Array([1]) },
        ]),
        "seed-detector",
        () => {},
      ),
    ).rejects.toThrow(`The archive contains image ${DIGEST} more than once`);
  } finally {
    request.mockRestore();
  }
});

test("an archive targeting another model is refused before uploading a blob", async () => {
  const request = spyOn(globalThis, "fetch");
  try {
    await expect(
      importDatasetArchive(
        await archive([
          manifestEntry({ ...manifest([]), dataset: "春".repeat(40) }),
        ]),
        "another-model",
        () => {},
      ),
    ).rejects.toThrow(/belongs to model/);
    expect(request).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
  }
});

test("the manifest entry must use the canonical spelling of its scope", async () => {
  const entry = manifestEntry(manifest([]));
  await expect(
    importDatasetArchive(
      await archive([{ ...entry, name: "datasets/%61rchive-test.json" }]),
      "seed-detector",
      () => {},
    ),
  ).rejects.toThrow(/manifest/i);
});
