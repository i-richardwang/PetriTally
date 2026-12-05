import fs from "node:fs";
import path from "node:path";

import { expect, test } from "bun:test";

import { archiveFilename, manifestEntryName } from "./archive-format";
import { DatasetManifestTooLargeError } from "./errors";
import { MAX_DATASET_IMAGES } from "./limits";
import {
  datasetManifestSchema,
  encodeDatasetManifest,
  MAX_DATASET_MANIFEST_BYTES,
} from "./manifest";

const CONTRACT_FIXTURE = path.resolve(
  import.meta.dir,
  "../../../../tests/fixtures/contracts/dataset-manifest.json",
);

function contractFixture(): unknown {
  const document = JSON.parse(fs.readFileSync(CONTRACT_FIXTURE, "utf-8"));
  document.images[0].unclear = false;
  return document;
}

test("shared dataset manifest contract", () => {
  const dataset = datasetManifestSchema.parse(contractFixture());

  expect(dataset.dataset).toBe("seed-set");
  expect(dataset.images[0]?.annotation?.instances).toHaveLength(1);
});

test("manifest documents must describe their enclosing image", () => {
  const dataset = contractFixture() as {
    images: [{ annotation: { image: { digest: string } } }];
  };
  dataset.images[0].annotation.image.digest = "d".repeat(64);

  expect(datasetManifestSchema.safeParse(dataset).success).toBe(false);
});

test("a manifest names each image once", () => {
  const dataset = contractFixture() as {
    images: unknown[];
  };
  dataset.images.push(dataset.images[0]);

  expect(datasetManifestSchema.safeParse(dataset).success).toBe(false);
});

test("manifest encoding is canonical and bounded", () => {
  const dataset = datasetManifestSchema.parse(contractFixture());
  const encoded = encodeDatasetManifest(dataset);

  expect(new TextDecoder().decode(encoded)).toBe(
    `${JSON.stringify(dataset)}\n`,
  );

  expect(() =>
    encodeDatasetManifest({
      ...dataset,
      images: Array(MAX_DATASET_IMAGES + 1).fill(dataset.images[0]),
    }),
  ).toThrow(DatasetManifestTooLargeError);
  dataset.images[0]!.filename = "x".repeat(MAX_DATASET_MANIFEST_BYTES);
  expect(() => encodeDatasetManifest(dataset)).toThrow(
    DatasetManifestTooLargeError,
  );
});

test("manifest requires an explicit unclear flag", () => {
  const dataset = contractFixture() as { images: [{ unclear?: boolean }] };
  delete dataset.images[0].unclear;
  expect(datasetManifestSchema.safeParse(dataset).success).toBe(false);
});

test("portable names match seedctl for ASCII punctuation and bounded UTF-8", () => {
  for (const [name, stem] of [
    ["AZaz09!'()*~-_. /", "AZaz09!'()*~-_.%20%2F"],
    ["春".repeat(40), `${"%E6%98%A5".repeat(17)}%E6%98-424ce0789ab5890a`],
  ] as const) {
    expect(manifestEntryName(name)).toBe(`datasets/${stem}.json`);
    expect(archiveFilename(name)).toBe(`${stem}.zip`);
  }
});
