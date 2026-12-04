import { createHash } from "node:crypto";

import { canonicalJson } from "../../lib/json/canonical";

export function contentDigest(content: Uint8Array | string): string {
  return createHash("sha256").update(content).digest("hex");
}

export function documentDigest(value: unknown): string {
  return contentDigest(canonicalJson(value));
}
