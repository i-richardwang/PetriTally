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
/** A batch on view image by image, with the image on view. */
export type ImageBatchView = Extract<BatchView, { view: "image" }>;
export type BatchDetail = BatchView["detail"];
export type ChangeRow = BatchDetail["ops"][number];

/** An initial scan or a calibration, the two kinds of batch a reader tells apart. */
export function batchKindLabel(batch: { initial: boolean }): string {
  return batch.initial ? m.batch_kind_initial() : m.batch_kind_calibration();
}

/** A batch by the title its author gave it, or by its kind and what it touches. */
export function batchTitle(batch: BatchSummary): string {
  if (batch.title) return batch.title;
  const kind = batchKindLabel(batch);
  return batch.images === 1 && batch.filename
    ? m.batch_untitled_file({ kind, file: batch.filename })
    : m.batch_untitled_images({ kind, count: batch.images });
}

/**
 * The three task queues of a review: what needs a person's look (uncertain,
 * flags and conflicts), the high-confidence suggestions a person can accept
 * together, and what has been decided.
 */
export type Queue = "check" | "certain" | "done";

export function needsCheck(row: ChangeRow): boolean {
  return !!row.op.uncertain || row.op.type === "flag" || !!row.conflict;
}

export function queueOf(row: ChangeRow): Queue {
  if (row.status !== "pending") return "done";
  return needsCheck(row) ? "check" : "certain";
}

/** Whether a pending change can be accepted as it stands. */
export function acceptable(row: ChangeRow): boolean {
  return row.status === "pending" && !row.conflict && !locationFlag(row.op);
}

/** Images of the batch that sit in a validation subset. */
export function validationImages(
  detail: Pick<BatchDetail, "memberships">,
): Set<string> {
  return new Set(
    detail.memberships
      .filter((member) => member.split === "val")
      .map((member) => member.imageId),
  );
}

/** How many boxes a group of changes adds, changes and removes. */
export function changeCounts(rows: readonly ChangeRow[]) {
  const counts = { added: 0, changed: 0, removed: 0 };
  for (const { op } of rows) {
    if (op.type === "add") counts.added++;
    else if (op.type === "remove") counts.removed++;
    else if (op.type !== "flag") counts.changed++;
  }
  return counts;
}

/** The name of a kind of change, telling class from position for an edit. */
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

/** Why a change could not be applied, in the reader's words. */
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

/** The decided state of a change, as a word. */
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

/** The rows of one queue, grouped by image in the batch's image order. */
export function groupByImage(rows: readonly ChangeRow[]) {
  const groups = new Map<string, ChangeRow[]>();
  for (const row of rows) {
    const group = groups.get(row.imageId);
    if (group) group.push(row);
    else groups.set(row.imageId, [row]);
  }
  return [...groups].map(([imageId, items]) => ({ imageId, items }));
}

/**
 * The next row to review after `current` was decided, in the order the
 * queue shows: the one after it, or else the one before.
 */
export function nextAfter(
  ordered: readonly ChangeRow[],
  current: string,
): string | null {
  const at = ordered.findIndex((row) => row.id === current);
  if (at === -1) return ordered[0]?.id ?? null;
  return ordered[at + 1]?.id ?? ordered[at - 1]?.id ?? null;
}

/**
 * The images of a batch with what is left to do on each: pending changes,
 * of which `checks` need a person's look, what a scan-only decision would do
 * to its coverage, and whether the image still waits on a person.
 */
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
