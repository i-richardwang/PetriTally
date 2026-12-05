// Archive layout: manifest first under datasets/<name>.json, then blobs/<xx>/<digest>.

import { sha256Hex } from "../../lib/sha256";
import { MAX_IMAGE_BYTES } from "../images/canonical";
import { MAX_DATASET_IMAGES } from "./limits";

function portableStem(dataset: string): string {
  const encoded = encodeURIComponent(dataset);
  if (encoded.length + ".json".length <= 200) return encoded;
  const prefix = encoded.slice(0, 160).replace(/%[0-9A-F]?$/, "");
  const suffix = sha256Hex(new TextEncoder().encode(dataset)).slice(0, 16);
  return `${prefix}-${suffix}`;
}

export function manifestEntryName(dataset: string): string {
  return `datasets/${portableStem(dataset)}.json`;
}

export function blobEntryName(digest: string): string {
  return `blobs/${digest.slice(0, 2)}/${digest}`;
}

export function archiveFilename(dataset: string): string {
  return `${portableStem(dataset)}.zip`;
}

type EntryKind = { kind: "manifest" } | { kind: "blob"; digest: string };

const MANIFEST_ENTRY = /^datasets\/([^/]+)\.json$/;

const BLOB_ENTRY = /^blobs\/([0-9a-f]{2})\/(\1[0-9a-f]{62})$/;

export function entryKind(name: string): EntryKind | null {
  if (MANIFEST_ENTRY.test(name)) return { kind: "manifest" };
  const blob = BLOB_ENTRY.exec(name);
  if (blob) return { kind: "blob", digest: blob[2]! };
  return null;
}

export const DATASET_ARCHIVE_LIMITS = {
  maxEntries: MAX_DATASET_IMAGES + 1,
  maxEntryBytes: MAX_IMAGE_BYTES,
};
