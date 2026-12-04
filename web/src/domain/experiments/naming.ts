export function replicateCodes(
  treatment: string,
  replicates: number,
  taken: readonly string[],
): string[] {
  const used = new Set(taken.map((code) => code.toLowerCase()));
  const codes: string[] = [];
  for (let replicate = 1; codes.length < replicates; replicate += 1) {
    const code = `${treatment}-${replicate}`;
    if (used.has(code.toLowerCase())) continue;
    used.add(code.toLowerCase());
    codes.push(code);
  }
  return codes;
}

export function filenameStem(filename: string): string {
  const normalized = filename.normalize("NFC").trim();
  const dot = normalized.lastIndexOf(".");
  return (dot > 0 ? normalized.slice(0, dot) : normalized).trim();
}

function looseCode(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Match an exact normalized stem first, else a unique separator-prefixed suffix (e.g. IMG_0413_T1-2).
export function suggestUnit(
  filename: string,
  codes: readonly string[],
): string | null {
  const stem = looseCode(filenameStem(filename));
  if (!stem) return null;
  const exact = codes.filter((code) => looseCode(code) === stem);
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) return null;
  const suffixed = codes.filter((code) => stem.endsWith(`-${looseCode(code)}`));
  if (suffixed.length !== 1) return null;
  return suffixed[0]!;
}

function compareFilenames(left: string, right: string): number {
  return filenameStem(left).localeCompare(filenameStem(right), "en", {
    numeric: true,
  });
}

export function pairInOrder<Id>(
  images: readonly { id: Id; filename: string }[],
  units: readonly string[],
): Map<Id, string> {
  const shot = [...images].sort((left, right) =>
    compareFilenames(left.filename, right.filename),
  );
  const pairs = new Map<Id, string>();
  shot.forEach((image, index) => {
    const unit = units[index];
    if (unit !== undefined) pairs.set(image.id, unit);
  });
  return pairs;
}
