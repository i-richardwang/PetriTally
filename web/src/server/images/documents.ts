type DocumentImage =
  { digest: string } | { digest: string; width: number; height: number };

export function assertDocumentImage(
  subject: string,
  document: DocumentImage,
  image: { digest: string; width: number; height: number },
): void {
  if (document.digest !== image.digest) {
    throw new Error(
      `${subject} describes ${document.digest}, not ${image.digest}`,
    );
  }
  if (
    "width" in document &&
    (document.width !== image.width || document.height !== image.height)
  ) {
    throw new Error(
      `${subject} describes ${document.width}x${document.height}, ` +
        `not ${image.width}x${image.height}`,
    );
  }
}
