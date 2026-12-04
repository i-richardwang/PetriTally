import {
  MAX_UPLOADED_IMAGE_PIXELS,
  reducedImageSize,
} from "../../domain/images/canonical";
import { encodedImageSize } from "../../lib/image/size";
import { m } from "../../paraglide/messages";

// Read enough leading bytes to find image dimensions past camera EXIF/metadata.
const HEADER_BYTES = 512 * 1024;

const REDUCED_QUALITY = 0.95;

async function reduce(file: File): Promise<Blob> {
  const source = await createImageBitmap(file);
  try {
    // Header dimensions may be pre-EXIF; createImageBitmap returns oriented dimensions.
    const target = reducedImageSize(source);
    if (!target) return file;
    const canvas = new OffscreenCanvas(target.width, target.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas to draw the photograph on");
    // Match server white background for transparent sources and verify the browser backed the canvas.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, target.width, target.height);
    if (context.getImageData(0, 0, 1, 1).data[3] !== 255) {
      throw new Error("The canvas is larger than the browser can paint");
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, target.width, target.height);
    return await canvas.convertToBlob({
      type: "image/jpeg",
      quality: REDUCED_QUALITY,
    });
  } finally {
    source.close();
  }
}

export async function reducedForUpload(file: File): Promise<File> {
  const header = new Uint8Array(
    await file.slice(0, HEADER_BYTES).arrayBuffer(),
  );
  const declared = encodedImageSize(header);
  // Unrecognized headers (e.g. TIFF) upload as-is for server validation.
  if (!declared || !reducedImageSize(declared)) return file;
  const reduced = await reduce(file).catch(() => {
    throw new Error(
      m.image_not_reduced({
        megapixels: MAX_UPLOADED_IMAGE_PIXELS / 1_000_000,
      }),
    );
  });
  return new File([reduced], file.name, {
    type: reduced.type,
    lastModified: file.lastModified,
  });
}
