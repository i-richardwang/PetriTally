import { sha256Hex } from "../../lib/sha256";
import { MAX_IMAGE_BYTES } from "../images/canonical";
import { MAX_CORPUS_IMAGES } from "./limits";

function portableStem(name: string): string {
  const encoded = encodeURIComponent(name).replace(
    /^(?=(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))./i,
    (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  if (encoded.length + ".json".length <= 200) return encoded;
  const prefix = encoded.slice(0, 160).replace(/%[0-9A-F]?$/, "");
  const suffix = sha256Hex(new TextEncoder().encode(name)).slice(0, 16);
  return `${prefix}-${suffix}`;
}

export function manifestEntryName(model: string, tag: string | null): string {
  return tag === null
    ? `corpora/${portableStem(model)}/corpus.json`
    : `corpora/${portableStem(model)}/tags/${portableStem(tag.toLowerCase())}.json`;
}

export function blobEntryName(digest: string): string {
  return `blobs/${digest.slice(0, 2)}/${digest}`;
}

export function archiveFilename(model: string, tag: string | null): string {
  return `${portableStem(tag === null ? model : `${model}-${tag}`)}.zip`;
}

type EntryKind = { kind: "manifest" } | { kind: "blob"; digest: string };

const MANIFEST_ENTRY = /^corpora\/[^/]+\/(?:corpus|tags\/[^/]+)\.json$/;

const BLOB_ENTRY = /^blobs\/([0-9a-f]{2})\/(\1[0-9a-f]{62})$/;

export function entryKind(name: string): EntryKind | null {
  if (MANIFEST_ENTRY.test(name)) return { kind: "manifest" };
  const blob = BLOB_ENTRY.exec(name);
  if (blob) return { kind: "blob", digest: blob[2]! };
  return null;
}

export const CORPUS_ARCHIVE_LIMITS = {
  maxEntries: MAX_CORPUS_IMAGES + 1,
  maxEntryBytes: MAX_IMAGE_BYTES,
};
