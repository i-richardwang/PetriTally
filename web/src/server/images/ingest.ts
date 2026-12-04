import sharp from "sharp";

import {
  MAX_SOURCE_IMAGE_PIXELS,
  SOURCE_IMAGE_FORMATS,
} from "../../domain/images/canonical";
import { ImageSourceInvalidError } from "../../domain/images/errors";
import { contentDigest } from "../infra/digest";
import { processImage } from "./processing";

// Canonical AVIF encoding parameters. Orientation and ICC profiles are baked into
// pixels because downstream decoders ignore metadata. Changing these alters image
// digests and model inputs; effort=0 avoids multi-second encoding overhead.
const QUALITY = 90;
const EFFORT = 0;
// AVIF maximum dimension.
const MAX_EDGE_PIXELS = 16384;

const SOURCE_FORMAT_SET = new Set<string>(SOURCE_IMAGE_FORMATS);

// Reject non-canonical encodings so imported images preserve their exact digest.
export async function canonicalImageSize(
  bytes: Uint8Array,
): Promise<{ width: number; height: number }> {
  const metadata = await sharp(bytes, {
    failOn: "error",
    limitInputPixels: MAX_SOURCE_IMAGE_PIXELS,
  })
    .metadata()
    .catch(() => null);
  if (
    metadata?.format !== "heif" ||
    metadata.compression !== "av1" ||
    (metadata.pages ?? 1) !== 1 ||
    !metadata.width ||
    !metadata.height ||
    metadata.width > MAX_EDGE_PIXELS ||
    metadata.height > MAX_EDGE_PIXELS ||
    metadata.space !== "srgb" ||
    metadata.channels !== 3 ||
    metadata.depth !== "uchar" ||
    metadata.hasAlpha !== false ||
    metadata.hasProfile ||
    metadata.orientation !== undefined
  ) {
    throw new ImageSourceInvalidError("The bytes are not a canonical image");
  }
  return { width: metadata.width, height: metadata.height };
}

export interface CanonicalImage {
  digest: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

export async function canonicalize(
  source: Uint8Array,
): Promise<CanonicalImage> {
  return processImage(() => canonicalizeSource(source));
}

async function canonicalizeSource(source: Uint8Array): Promise<CanonicalImage> {
  const unsupported = () =>
    new ImageSourceInvalidError(
      "The file must contain a JPEG, PNG, or TIFF image",
    );
  // Disable Sharp's pixel limit for header reads so oversized images fail with a size error, not a decode error.
  const metadata = await sharp(source, {
    failOn: "error",
    limitInputPixels: false,
  })
    .metadata()
    .catch(() => {
      throw unsupported();
    });
  const { format, width, height } = metadata;
  if (!format || !SOURCE_FORMAT_SET.has(format)) throw unsupported();
  if ((metadata.pages ?? 1) !== 1) {
    throw new ImageSourceInvalidError(
      "The file must contain exactly one image",
    );
  }
  if (!width || !height) {
    throw new ImageSourceInvalidError("The file does not decode as an image");
  }
  if (width > MAX_EDGE_PIXELS || height > MAX_EDGE_PIXELS) {
    throw new ImageSourceInvalidError(
      `Edges longer than ${MAX_EDGE_PIXELS} pixels cannot be stored: ${width}x${height}`,
    );
  }
  if (width * height > MAX_SOURCE_IMAGE_PIXELS) {
    throw new ImageSourceInvalidError(
      `Images of more than ${MAX_SOURCE_IMAGE_PIXELS / 1_000_000} megapixels cannot be stored: ${width}x${height}`,
    );
  }
  const { data, info } = await sharp(source, {
    failOn: "error",
    limitInputPixels: MAX_SOURCE_IMAGE_PIXELS,
  })
    .rotate()
    .toColourspace("srgb")
    .flatten({ background: "#fff" })
    .avif({ quality: QUALITY, effort: EFFORT })
    .toBuffer({ resolveWithObject: true })
    .catch(() => {
      throw new ImageSourceInvalidError(
        "The file cannot be converted into a supported image",
      );
    });
  const bytes = new Uint8Array(data);
  return {
    digest: contentDigest(bytes),
    bytes,
    width: info.width,
    height: info.height,
  };
}
