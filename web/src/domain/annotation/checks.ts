import type { AnnotationProposal } from "../annotation-runs/schema";
import { sameBox } from "./geometry";
import type { AnnotationInstance } from "./schema";

function unchanged(
  item: AnnotationInstance,
  now: AnnotationInstance | undefined,
): boolean {
  return (
    now !== undefined &&
    now.class === item.class &&
    sameBox(now.bbox, item.bbox)
  );
}

export function openChecks(
  proposal: AnnotationProposal,
  instances: AnnotationInstance[],
): AnnotationInstance[] {
  const now = new Map(instances.map((item) => [item.id, item]));
  const uncertain = new Set(proposal.uncertainIds);
  return proposal.document.instances.filter(
    (item) => uncertain.has(item.id) && unchanged(item, now.get(item.id)),
  );
}
