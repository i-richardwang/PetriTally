import {
  imageProgress,
  locationFlag,
} from "../../domain/annotation/changesets";
import type {
  getChangeset,
  getChangesetList,
} from "../../functions/changesets";
import { m } from "../../paraglide/messages";

export type BatchSummary = Awaited<
  ReturnType<typeof getChangesetList>
>["batches"][number];
export type BatchView = NonNullable<Awaited<ReturnType<typeof getChangeset>>>;
export type ImageBatchView = Extract<BatchView, { view: "image" }>;
export type BatchDetail = BatchView["detail"];
export type ChangeRow = BatchDetail["ops"][number];

export function batchKindLabel(batch: { initial: boolean }): string {
  return batch.initial ? m.batch_kind_initial() : m.batch_kind_calibration();
}

export function batchTitle(batch: BatchSummary): string {
  if (batch.title) return batch.title;
  const kind = batchKindLabel(batch);
  return batch.images === 1 && batch.filename
    ? m.batch_untitled_file({ kind, file: batch.filename })
    : m.batch_untitled_images({ kind, count: batch.images });
}

export type Queue = "check" | "certain" | "done";

export function needsCheck(row: ChangeRow): boolean {
  return !!row.op.uncertain || row.op.type === "flag" || !!row.conflict;
}

export function queueOf(row: ChangeRow): Queue {
  if (row.status !== "pending") return "done";
  return needsCheck(row) ? "check" : "certain";
}

export function acceptable(row: ChangeRow): boolean {
  return row.status === "pending" && !row.conflict && !locationFlag(row.op);
}

export function validationImages(
  detail: Pick<BatchDetail, "memberships">,
): Set<string> {
  return new Set(
    detail.memberships
      .filter((member) => member.split === "val")
      .map((member) => member.imageId),
  );
}

export function changeCounts(rows: readonly ChangeRow[]) {
  const counts = { added: 0, changed: 0, removed: 0 };
  for (const { op } of rows) {
    if (op.type === "add") counts.added++;
    else if (op.type === "remove") counts.removed++;
    else if (op.type !== "flag") counts.changed++;
  }
  return counts;
}

export function changeLabel(row: ChangeRow): string {
  const { op } = row;
  switch (op.type) {
    case "add":
      return m.batch_add();
    case "update":
      return op.class && !op.bbox
        ? m.batch_update_class()
        : op.bbox && !op.class
          ? m.batch_update_bbox()
          : m.batch_update();
    case "remove":
      return m.batch_remove();
    case "merge":
      return m.batch_merge();
    case "split":
      return m.batch_split();
    case "flag":
      return m.batch_flag();
  }
}

export function conflictLabel(conflict: string): string {
  switch (conflict) {
    case "pending-overlap":
      return m.batch_conflict_overlap();
    case "later-edit":
    case "source-changed":
      return m.batch_conflict_later();
    case "class-unavailable":
      return m.batch_conflict_class();
    case "site-occupied":
    case "id-occupied":
      return m.batch_conflict_occupied();
    default:
      return m.batch_conflict_other();
  }
}

export function decisionLabel(row: ChangeRow): string {
  if (row.conflict === "superseded") return m.batch_superseded();
  switch (row.status) {
    case "pending":
      return m.batch_pending();
    case "applied":
      return m.batch_applied();
    case "rejected":
      return m.batch_rejected();
    case "reverted":
      return m.batch_reverted();
  }
}

export function groupByImage(rows: readonly ChangeRow[]) {
  const groups = new Map<string, ChangeRow[]>();
  for (const row of rows) {
    const group = groups.get(row.imageId);
    if (group) group.push(row);
    else groups.set(row.imageId, [row]);
  }
  return [...groups].map(([imageId, items]) => ({ imageId, items }));
}

export function nextAfter(
  ordered: readonly ChangeRow[],
  current: string,
): string | null {
  const at = ordered.findIndex((row) => row.id === current);
  if (at === -1) return ordered[0]?.id ?? null;
  return ordered[at + 1]?.id ?? ordered[at - 1]?.id ?? null;
}

export function batchImages(detail: {
  images: Parameters<typeof imageProgress>[0];
  ops: readonly ChangeRow[];
}) {
  return imageProgress(detail.images, detail.ops).map(
    ({ imageId, pending, coverage, waiting }) => ({
      imageId,
      pending: pending.length,
      checks: pending.filter(needsCheck).length,
      coverage,
      waiting,
    }),
  );
}
