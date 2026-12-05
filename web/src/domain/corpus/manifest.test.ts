import fs from "node:fs";
import path from "node:path";

import { expect, test } from "bun:test";

import { archiveFilename, manifestEntryName } from "./archive-format";
import { CorpusManifestTooLargeError } from "./errors";
import { MAX_CORPUS_IMAGES } from "./limits";
import {
  corpusManifestSchema,
  encodeCorpusManifest,
  MAX_CORPUS_MANIFEST_BYTES,
} from "./manifest";

const CONTRACT_FIXTURE = path.resolve(
  import.meta.dir,
  "../../../../tests/fixtures/contracts/corpus-manifest.json",
);

function contractFixture(): unknown {
  return JSON.parse(fs.readFileSync(CONTRACT_FIXTURE, "utf-8"));
}

test("shared corpus manifest contract", () => {
  const manifest = corpusManifestSchema.parse(contractFixture());

  expect(manifest.tag).toBe("Spring");
  expect(manifest.images[0]?.annotation?.instances).toHaveLength(1);
});

test("manifest documents must describe their enclosing image", () => {
  const manifest = contractFixture() as {
    images: [{ annotation: { image: { digest: string } } }];
  };
  manifest.images[0].annotation.image.digest = "d".repeat(64);

  expect(corpusManifestSchema.safeParse(manifest).success).toBe(false);
});

test("a manifest names each image once", () => {
  const manifest = contractFixture() as {
    images: unknown[];
  };
  manifest.images.push(manifest.images[0]);

  expect(corpusManifestSchema.safeParse(manifest).success).toBe(false);
});

test("manifest encoding is canonical and bounded", () => {
  const manifest = corpusManifestSchema.parse(contractFixture());
  const encoded = encodeCorpusManifest(manifest);

  expect(new TextDecoder().decode(encoded)).toBe(
    `${JSON.stringify(manifest)}\n`,
  );

  expect(() =>
    encodeCorpusManifest({
      ...manifest,
      images: Array(MAX_CORPUS_IMAGES + 1).fill(manifest.images[0]),
    }),
  ).toThrow(CorpusManifestTooLargeError);
  manifest.images[0]!.filename = "x".repeat(MAX_CORPUS_MANIFEST_BYTES);
  expect(() => encodeCorpusManifest(manifest)).toThrow(
    CorpusManifestTooLargeError,
  );
});

test("manifest requires an explicit unclear flag", () => {
  const manifest = contractFixture() as { images: [{ unclear?: boolean }] };
  delete manifest.images[0].unclear;
  expect(corpusManifestSchema.safeParse(manifest).success).toBe(false);
});

test("archive paths and download names match the shared layout", () => {
  const cases = JSON.parse(
    fs.readFileSync(
      path.resolve(
        import.meta.dir,
        "../../../../tests/fixtures/corpus-layout.json",
      ),
      "utf-8",
    ),
  );
  for (const item of cases) {
    expect(manifestEntryName(item.model, item.tag)).toBe(item.path);
    expect(archiveFilename(item.model, item.tag)).toBe(item.filename);
  }
});

test("tag length counts Unicode code points", () => {
  const manifest = corpusManifestSchema.parse(contractFixture());
  const tag = "𠮷🌱".repeat(40);
  expect(corpusManifestSchema.parse({ ...manifest, tag }).tag).toBe(tag);
  expect(
    corpusManifestSchema.safeParse({ ...manifest, tag: `${tag}春` }).success,
  ).toBe(false);
});
