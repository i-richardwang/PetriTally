import type { PixelSize } from "../../lib/image/size";

export const SOURCE_IMAGE_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".tif",
  ".tiff",
] as const;

export const SOURCE_IMAGE_FORMATS = ["jpeg", "png", "tiff"] as const;

// Bounds decoded memory per image while allowing 26 MP sources.
export const MAX_SOURCE_IMAGE_PIXELS = 40_000_000;

// Cap uploads at 26 MP so 24-26 MP camera photos stay unresized with stable digests.
export const MAX_UPLOADED_IMAGE_PIXELS = 26_000_000;

export function reducedImageSize({
  width,
  height,
}: PixelSize): PixelSize | null {
  const pixels = width * height;
  if (pixels <= MAX_UPLOADED_IMAGE_PIXELS) return null;
  const scale = Math.sqrt(MAX_UPLOADED_IMAGE_PIXELS / pixels);
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}

export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

// Canonical stored format: opaque, EXIF-oriented sRGB AVIF.
export const CANONICAL_IMAGE_MEDIA_TYPE = "image/avif";

export function sourceImageFileError(file: {
  name: string;
  size: number;
}): "unsupported" | "empty" | "too_large" | null {
  const dot = file.name.lastIndexOf(".");
  const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  if (!SOURCE_IMAGE_EXTENSIONS.some((accepted) => accepted === extension)) {
    return "unsupported";
  }
  if (file.size === 0) return "empty";
  if (file.size > MAX_IMAGE_BYTES) return "too_large";
  return null;
}
