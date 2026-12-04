import { z } from "zod";

import { imageDigestSchema } from "../images/schema";
import { calendarDaySchema, experimentIdSchema } from "./schema";

export const placedPhotoSchema = z.strictObject({
  digest: imageDigestSchema,
  filename: z.string(),
  unit: z.string(),
  observedOn: calendarDaySchema,
});

export type PlacedPhoto = z.infer<typeof placedPhotoSchema>;

export const MAX_PLACED_PHOTOS_ASKED = 500;

export const placedPhotosRequestSchema = z.strictObject({
  experiment: experimentIdSchema,
  digests: z.array(imageDigestSchema).max(MAX_PLACED_PHOTOS_ASKED),
});

export type PhotoConflict =
  | { kind: "placed"; placed: PlacedPhoto }
  | { kind: "repeated"; filename: string };

export function photoConflicts<Id>(
  batch: readonly { id: Id; digest: string; filename: string }[],
  placed: readonly PlacedPhoto[],
): Map<Id, PhotoConflict> {
  const held = new Map(placed.map((photo) => [photo.digest, photo]));
  const first = new Map<string, string>();
  const conflicts = new Map<Id, PhotoConflict>();
  for (const photo of batch) {
    const holding = held.get(photo.digest);
    const earlier = first.get(photo.digest);
    if (holding) conflicts.set(photo.id, { kind: "placed", placed: holding });
    else if (earlier !== undefined) {
      conflicts.set(photo.id, { kind: "repeated", filename: earlier });
    } else first.set(photo.digest, photo.filename);
  }
  return conflicts;
}
