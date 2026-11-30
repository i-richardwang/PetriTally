import type {
  BoxDelta,
  InspectionTarget,
} from "../../domain/annotation/changesets";
import type {
  AnnotationInstance,
  AnnotationRef,
} from "../../domain/annotation/schema";
import { AnnotationRunConflictError } from "../../domain/annotation-runs/errors";
import {
  boundingRectangle,
  type ImageRectangle,
  sourcePixel,
} from "../../domain/images/geometry";
import { readImageCrop } from "../images/public";
import { database } from "../infra/db/client";
import { requireModel } from "../models/public";
import { readReadings } from "../readings/public";
import { markCrop } from "./rendering";

export async function inspectRegion(
  ref: AnnotationRef,
  target: InspectionTarget,
  comparison?: { delta: BoxDelta; recorded: boolean; anchor?: ImageRectangle },
) {
  const db = await database();
  const [reading, model] = await Promise.all([
    readReadings(ref, db),
    requireModel(ref.modelId, db),
  ]);
  if (!reading) throw new AnnotationRunConflictError("Unknown image");
  const instances = reading.annotation?.instances ?? [];
  const sites = target.roi
    ? [target.roi]
    : target.points
      ? target.points.map(sourcePixel)
      : (target.boxIds ?? []).map((id) => {
          const box = instances.find((b) => b.id === id);
          if (!box) throw new AnnotationRunConflictError(`Unknown box: ${id}`);
          return box.bbox;
        });
  const area = boundingRectangle(sites);
  const { x: left, y: top } = area;
  const right = left + area.width,
    bottom = top + area.height;
  if (left < 0 || top < 0 || right > reading.width || bottom > reading.height)
    throw new AnnotationRunConflictError("Inspection outside image");
  const margin = Math.max(
    48,
    Math.ceil(Math.max(right - left, bottom - top) * 0.4),
  );
  const x = Math.max(0, Math.floor(left - margin)),
    y = Math.max(0, Math.floor(top - margin));
  const crop = {
    x,
    y,
    width: Math.min(reading.width, Math.ceil(right + margin)) - x,
    height: Math.min(reading.height, Math.ceil(bottom + margin)) - y,
  };
  if (crop.width * crop.height > 4194304)
    throw new AnnotationRunConflictError("Inspect a smaller area");
  const clean = await readImageCrop(ref.digest, crop);
  const visible = (b: AnnotationInstance) =>
    b.bbox.x < crop.x + crop.width &&
    b.bbox.x + b.bbox.width > x &&
    b.bbox.y < crop.y + crop.height &&
    b.bbox.y + b.bbox.height > y;
  const boxes = instances.filter(visible);
  const render = (side: AnnotationInstance[]) =>
    markCrop(clean, crop, side, model.classes, comparison?.anchor);
  const delta = comparison?.delta;
  // Historical evidence fixes both sides of the decision even after a later edit.
  // A pending proposal still needs to show the reviewer what occupies the site today.
  const affected = new Set(
    [...(delta?.before ?? []), ...(delta?.after ?? [])].map((b) => b.id),
  );
  const context = boxes.filter((b) => !affected.has(b.id));
  const before = await render(
    comparison?.recorded
      ? [...context, ...comparison.delta.before.filter(visible)]
      : boxes,
  );
  const after = delta
    ? await render([...context, ...delta.after.filter(visible)])
    : before;
  return {
    crop,
    classes: model.classes,
    instructions: model.annotation.instructions,
    boxes: boxes.map((b, i) => ({ ...b, number: i + 1 })),
    revisionId: reading.revisionId,
    clean,
    before,
    after,
  };
}
