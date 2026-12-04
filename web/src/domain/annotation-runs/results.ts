import type { AnnotationInstance } from "../annotation/schema";
import {
  type ImageRectangle,
  type ImageRegion,
  intersectionOverUnion,
} from "../images/geometry";
import { type AnnotationDefinition, annotationContentSchema } from "./schema";
import { owns, type RegionProposal, regionBoxes, tiles } from "./tasks";

const SAME_OBJECT_IOU = 0.5;

// Priority order (highest first) when deduplicating sightings across regions.
const STANDINGS = ["retained", "owned", "context", "partial"] as const;
type Standing = (typeof STANDINGS)[number];

interface Sighting {
  region: string;
  bbox: ImageRectangle;
  standing: Standing;
}

// Greedily cluster cross-region sightings with IoU >= SAME_OBJECT_IOU (class-agnostic),
// highest IoU first, with at most one sighting per region per cluster.
function sameObjects<T extends Sighting>(sightings: T[]): T[][] {
  const pairs: [number, number, number][] = [];
  const order = sightings
    .map((_, index) => index)
    .sort((a, b) => sightings[a]!.bbox.x - sightings[b]!.bbox.x);
  let active: number[] = [];
  for (const current of order) {
    const b = sightings[current]!;
    active = active.filter((index) => {
      const a = sightings[index]!.bbox;
      return a.x + a.width > b.bbox.x;
    });
    for (const index of active) {
      const a = sightings[index]!;
      if (a.region === b.region) continue;
      const overlap = intersectionOverUnion(a.bbox, b.bbox);
      if (overlap >= SAME_OBJECT_IOU)
        pairs.push([
          overlap,
          Math.min(index, current),
          Math.max(index, current),
        ]);
    }
    active.push(current);
  }
  pairs.sort((x, y) => y[0] - x[0] || x[1] - y[1] || x[2] - y[2]);
  const groups = sightings.map((_, index) => [index]);
  const group = sightings.map((_, index) => index);
  for (const [, a, b] of pairs) {
    const into = group[a]!,
      from = group[b]!;
    if (into === from) continue;
    const regions = new Set(groups[into]!.map((i) => sightings[i]!.region));
    if (groups[from]!.some((i) => regions.has(sightings[i]!.region))) continue;
    for (const index of groups[from]!) group[index] = into;
    groups[into]!.push(...groups[from]!);
    groups[from] = [];
  }
  return groups
    .filter((members) => members.length > 0)
    .map((members) => members.sort((a, b) => a - b))
    .sort((a, b) => a[0]! - b[0]!)
    .map((members) => members.map((i) => sightings[i]!));
}

// Select the highest-standing sighting (grid order breaks ties);
// drop unconfirmed single-region halo sightings.
function representative<T extends Sighting>(object: T[]): T | null {
  const rank = (s: T) => STANDINGS.indexOf(s.standing);
  const best = object.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  const confirmed =
    object.length > 1 ||
    best.standing === "retained" ||
    best.standing === "owned";
  return confirmed ? best : null;
}

// Merge redrawn region outputs with retained boxes from untouched tiles,
// deduplicating objects that straddle region seams.
export function collectRegions(
  definition: AnnotationDefinition,
  tasks: { taskId: string; region: ImageRegion; response: RegionProposal }[],
) {
  const boxes: (Sighting & AnnotationInstance & { uncertain: boolean })[] = [];
  for (const { taskId, region, response } of tasks) {
    for (const { owned, cut, ...box } of regionBoxes(
      response,
      region,
      definition,
    ))
      boxes.push({
        ...box,
        id: `${taskId}/${box.id}`,
        region: region.id,
        standing: owned ? "owned" : cut ? "partial" : "context",
      });
  }
  const redrawn = new Set(tasks.map((task) => task.region.id));
  const inputUncertain = new Set(definition.inputUncertainIds);
  for (const tile of tiles(definition)) {
    if (redrawn.has(tile.id)) continue;
    const kept = { region: tile.id, standing: "retained" } as const;
    for (const item of definition.input ?? []) {
      if (owns(tile.core, item.bbox))
        boxes.push({
          ...item,
          ...kept,
          uncertain: inputUncertain.has(item.id),
        });
    }
  }
  const objects = sameObjects(boxes).flatMap(
    (object) => representative(object) ?? [],
  );
  return annotationContentSchema.parse({
    document: {
      schemaVersion: 1,
      image: definition.image,
      instances: objects.map(({ id, class: name, bbox }) => ({
        id,
        class: name,
        bbox,
      })),
    },
    uncertainIds: objects.filter((box) => box.uncertain).map((box) => box.id),
  });
}
