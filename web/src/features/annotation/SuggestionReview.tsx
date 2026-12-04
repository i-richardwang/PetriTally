import {
  ArrowRight,
  Ban,
  Check,
  CheckCheck,
  Eye,
  Flag,
  GitMerge,
  Pencil,
  Plus,
  Split,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { locationFlag, projectScan } from "../../domain/annotation/changesets";
import type {
  PendingSuggestion,
  Review,
} from "../../domain/annotation/readings";
import { boundingRectangle, sourcePixel } from "../../domain/images/geometry";
import {
  confirmScan,
  rejectScan,
  updateImageSuggestions,
} from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import type { AsyncAction } from "../../ui/hooks/useAsyncAction";
import { ActionIcon } from "../../ui/kit/ActionIcon";
import { Alert } from "../../ui/kit/Alert";
import { Block } from "../../ui/kit/Block";
import { Button } from "../../ui/kit/Button";
import { Flexbox } from "../../ui/kit/Flex";
import { Hotkey } from "../../ui/kit/Hotkey";
import { Icon } from "../../ui/kit/Icon";
import { ScrollShadow } from "../../ui/kit/ScrollShadow";
import { Tag } from "../../ui/kit/Tag";
import { Text } from "../../ui/kit/Text";
import { toast } from "../../ui/kit/Toast";
import { Tooltip } from "../../ui/kit/Tooltip";
import { classLabel } from "../../ui/model-names";
import { Stepper } from "../../ui/Stepper";
import { WorkbenchReviewBar, WorkbenchSection } from "../../ui/shell/Workbench";
import { ClassLabel } from "./ClassLabel";
import { useReviewKeys } from "./keys";
import { changeLabel, conflictLabel } from "./review-queue";

type DecisionOutcome =
  | ({ target: "scan" } & Awaited<ReturnType<typeof rejectScan>>)
  | ({ target: "patches" } & Awaited<
      ReturnType<typeof updateImageSuggestions>
    >);

const OP_ICONS = {
  add: { icon: Plus, tone: "success" as const },
  update: { icon: Pencil, tone: "warning" as const },
  merge: { icon: GitMerge, tone: "warning" as const },
  split: { icon: Split, tone: "warning" as const },
  remove: { icon: Trash2, tone: "error" as const },
  flag: { icon: Flag, tone: "warning" as const },
};

export function suggestionRegion({ op, delta }: PendingSuggestion) {
  const boxes = [...delta.before, ...delta.after].map((box) => box.bbox);
  if (op.type === "flag") {
    if (op.roi) boxes.push(op.roi);
    if (op.point) boxes.push(sourcePixel(op.point));
  }
  return boundingRectangle(boxes);
}

function canReclassify(row: PendingSuggestion) {
  return row.delta.after.length === 1 && !locationFlag(row.op);
}

export function SuggestionReview({
  review,
  classes,
  focused,
  onFocus,
  onSettled,
  before,
  onBefore,
  disabled,
  action,
}: {
  review: Review;
  classes: string[];
  focused?: PendingSuggestion;
  onFocus: (op?: PendingSuggestion) => void;
  onSettled?: () => unknown;
  before: boolean;
  onBefore: (before: boolean) => void;
  disabled: boolean;
  action: AsyncAction;
}) {
  const confirm = useConfirmDestructive();
  const listRef = useRef<HTMLOListElement>(null);
  const [heldWithPointer, setHeldWithPointer] = useState(false);
  const rows = review.pendingAi;
  const patchRows = rows.filter((item) => !item.fullScan);
  const index = focused ? rows.findIndex((row) => row.id === focused.id) : -1;
  const focusRow = (next?: PendingSuggestion, syncDomFocus = false) => {
    onFocus(next);
    if (!next || !syncDomFocus) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active.hasAttribute("data-ai-suggestion")
    ) {
      const target = listRef.current?.querySelector<HTMLElement>(
        `[data-ai-suggestion-id="${next.id}"]`,
      );
      target?.focus();
    }
  };
  const step = (offset: number) => {
    if (!rows.length) return;
    const nextIndex =
      index < 0
        ? offset > 0
          ? 0
          : rows.length - 1
        : (index + offset + rows.length) % rows.length;
    focusRow(rows[nextIndex], true);
  };
  const scanId = review.pendingScan?.changesetId;
  const base = review.annotation?.instances ?? null;
  const scanRows = rows.filter(
    (row) => row.fullScan && row.changesetId === scanId,
  );
  const scanInstances = scanId
    ? projectScan(
        base ?? [],
        scanRows.map(({ delta }) => delta),
        "human",
      )
    : null;
  const expectedRevisionId = review.revisionId;
  const submitDecision = async (
    kind: "apply" | "reject",
    row?: PendingSuggestion,
    reclassify?: string,
  ): Promise<DecisionOutcome> => {
    if (!row && scanId) {
      if (kind === "reject")
        return {
          target: "scan",
          ...(await rejectScan({
            data: { ref: review.ref, changesetId: scanId, expectedRevisionId },
          })),
        };
      if (!scanInstances) throw new Error(m.ai_decision_failed());
      return {
        target: "scan",
        ...(await confirmScan({
          data: {
            ref: review.ref,
            changesetId: scanId,
            scanOpIds: scanRows.map(({ id }) => id),
            revisionId: expectedRevisionId,
            base,
            instances: scanInstances,
          },
        })),
      };
    }
    return {
      target: "patches",
      ...(await updateImageSuggestions({
        data: {
          ref: review.ref,
          kind,
          scope: row ? "focused" : "bulk",
          ids: row ? [row.id] : patchRows.map(({ id }) => id),
          expectedRevisionId,
          reclassify,
        },
      })),
    };
  };
  const notifyOutcome = (
    kind: "apply" | "reject",
    row: PendingSuggestion | undefined,
    outcome: DecisionOutcome,
  ) => {
    if (
      kind !== "apply" ||
      row ||
      outcome.target !== "patches" ||
      outcome.skippedCount === 0
    )
      return;
    if (outcome.appliedCount > 0) {
      toast.success(
        m.ai_accept_partial_toast({
          applied: outcome.appliedCount,
          skipped: outcome.skippedCount,
        }),
      );
    } else {
      toast.error(m.ai_accept_none_toast());
    }
  };
  const finishOutcome = async (
    row: PendingSuggestion | undefined,
    outcome: DecisionOutcome,
  ) => {
    if (!outcome.remaining && !outcome.hasPendingScan) {
      onFocus();
      await onSettled?.();
    } else if (row && !outcome.pendingIds.includes(row.id)) {
      const { pendingIds } = outcome;
      focusRow(
        rows.slice(index + 1).find((next) => pendingIds.includes(next.id)) ??
          rows.find((next) => pendingIds.includes(next.id)),
        true,
      );
    }
  };
  const decide = async (
    kind: "apply" | "reject",
    row?: PendingSuggestion,
    reclassify?: string,
  ) => {
    const result = await action.run(
      () => submitDecision(kind, row, reclassify),
      m.ai_decision_failed(),
    );
    if (!result.ok) return;
    notifyOutcome(kind, row, result.value);
    await finishOutcome(row, result.value);
  };
  const ready = !disabled && !action.busy;
  const canBulk = ready && (!!scanId || patchRows.length > 0);
  const isFlagOnly = !!focused && locationFlag(focused.op);
  const canAccept =
    !!focused &&
    ready &&
    !focused.fullScan &&
    (!focused.conflict || focused.conflict === "site-occupied") &&
    !isFlagOnly;
  const accept = canAccept ? () => decide("apply", focused) : undefined;
  const reject =
    focused && ready && !focused.fullScan
      ? () => decide("reject", focused)
      : undefined;
  const reclassify =
    canAccept && canReclassify(focused)
      ? (at: number) => {
          const name = classes[at];
          if (name) {
            void decide("apply", focused, name);
          }
        }
      : undefined;
  const proposedClass =
    focused && canReclassify(focused) ? focused.delta.after[0]?.class : null;

  useReviewKeys({
    accept,
    reject,
    close: focused ? () => onFocus() : undefined,
    reclassify,
    previous: rows.length > 1 ? () => step(-1) : undefined,
    next: rows.length > 1 ? () => step(1) : undefined,
    before: focused ? onBefore : undefined,
  });

  const acceptLabel = scanId ? m.ai_confirm_scan() : m.ai_accept_image();
  const rejectLabel = scanId ? m.ai_reject_scan() : m.ai_reject_image();
  const decideAll = (kind: "apply" | "reject") => {
    const label = kind === "apply" ? acceptLabel : rejectLabel;
    if (kind === "apply" && !review.validation) {
      void decide(kind);
      return;
    }
    confirm({
      title: label,
      content:
        kind === "apply"
          ? m.ai_validation_warning()
          : scanId
            ? m.ai_reject_scan_description()
            : m.ai_reject_description(),
      confirmLabel: label,
      failure: m.ai_decision_failed(),
      onConfirm: async () => {
        const outcome = await submitDecision(kind);
        notifyOutcome(kind, undefined, outcome);
        await finishOutcome(undefined, outcome);
      },
    });
  };

  return (
    <>
      <WorkbenchSection
        title={
          rows.length === 0 && review.pendingScan
            ? m.batch_progress_scan()
            : m.ai_suggestions_count({ count: rows.length })
        }
      >
        {review.validation ? (
          <Alert type="warning" title={m.ai_validation_warning()} />
        ) : null}
        {disabled ? (
          <Alert type="warning" title={m.ai_save_edits_first()} />
        ) : null}
        <Flexbox horizontal gap={6} wrap="wrap">
          <Button
            size="small"
            icon={CheckCheck}
            disabled={!canBulk || (!!scanId && !scanInstances)}
            onClick={() => decideAll("apply")}
          >
            {acceptLabel}
          </Button>
          <Button
            size="small"
            type="text"
            icon={Ban}
            disabled={!canBulk}
            onClick={() => decideAll("reject")}
          >
            {rejectLabel}
          </Button>
        </Flexbox>
        {rows.length > 0 ? (
          <ScrollShadow size={14} className="max-h-80">
            <ol ref={listRef} className="flex flex-col gap-2">
              {rows.map((row) => {
                const selected = row.id === focused?.id;
                const { icon, tone } = OP_ICONS[row.op.type];
                return (
                  <li key={row.id}>
                    <Block
                      variant={selected ? "outlined" : "filled"}
                      padding={8}
                      gap={6}
                      className={
                        selected ? "border-primary-border" : "transition-colors"
                      }
                    >
                      <Flexbox horizontal align="center" gap={6}>
                        <Button
                          type="text"
                          size="small"
                          block
                          data-ai-suggestion=""
                          data-ai-suggestion-id={row.id}
                          aria-pressed={selected}
                          className="justify-start px-1"
                          onClick={() => onFocus(row)}
                        >
                          <Text
                            as="span"
                            type={tone}
                            className="inline-flex items-center"
                          >
                            <Icon icon={icon} size={14} />
                          </Text>
                          <Text as="span" weight="medium" ellipsis>
                            {changeLabel(row)}
                          </Text>
                        </Button>
                        {row.op.uncertain ? (
                          <Tag size="small" color="warning">
                            {m.ai_uncertain_tag()}
                          </Tag>
                        ) : null}
                      </Flexbox>
                      <ChangeSummary row={row} classes={classes} />
                      {row.op.reason ? (
                        <Text size="sm" type="secondary">
                          {row.op.reason}
                        </Text>
                      ) : null}
                      {row.conflict ? (
                        <Text size="sm" type="warning">
                          {conflictLabel(row.conflict)}
                        </Text>
                      ) : null}
                    </Block>
                  </li>
                );
              })}
            </ol>
          </ScrollShadow>
        ) : null}
      </WorkbenchSection>
      {focused ? (
        <WorkbenchReviewBar label={m.ai_suggestions_label()}>
          <Stepper
            previous={{
              label: m.ai_previous_change(),
              onClick: () => step(-1),
            }}
            next={{ label: m.ai_next_change(), onClick: () => step(1) }}
          >
            {m.ui_step_position({ index: index + 1, total: rows.length })}
          </Stepper>
          <span aria-hidden className="h-4 w-px flex-none bg-divider" />
          {!isFlagOnly && !focused.fullScan ? (
            <Button
              size="small"
              type="primary"
              icon={Check}
              disabled={!canAccept}
              onClick={accept}
            >
              {m.ai_accept_change()}
              <Hotkey compact keys="enter" />
            </Button>
          ) : null}
          {!focused.fullScan ? (
            <Button size="small" icon={X} disabled={!reject} onClick={reject}>
              {isFlagOnly ? m.ai_dismiss_flag() : m.ai_reject_change()}
              <Hotkey compact keys="backspace" />
            </Button>
          ) : null}
          <Button
            size="small"
            icon={Eye}
            aria-pressed={before}
            onClick={() => {
              if (!heldWithPointer) onBefore(!before);
              setHeldWithPointer(false);
            }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setHeldWithPointer(true);
              onBefore(true);
            }}
            onPointerUp={() => onBefore(false)}
            onPointerCancel={() => {
              onBefore(false);
              setHeldWithPointer(false);
            }}
          >
            {m.ai_hold_before()}
            <Hotkey compact keys="v" />
          </Button>
          {reclassify ? (
            <>
              <span aria-hidden className="h-4 w-px flex-none bg-divider" />
              <Flexbox horizontal align="center" gap={4} wrap="wrap">
                {classes.slice(0, 4).map((name, at) => (
                  <Tooltip
                    key={name}
                    title={m.ai_accept_as({ name: classLabel(name) })}
                  >
                    <Button
                      size="small"
                      type={name === proposedClass ? "default" : "text"}
                      aria-pressed={name === proposedClass}
                      onClick={() => reclassify(at)}
                    >
                      <ClassLabel classes={classes} name={name} />
                      <Hotkey compact keys={String(at + 1)} />
                    </Button>
                  </Tooltip>
                ))}
              </Flexbox>
            </>
          ) : null}
          <span className="flex-1" />
          <Tooltip hotkey="esc" title={m.ai_close_focus()}>
            <ActionIcon
              icon={X}
              size="small"
              aria-label={m.ai_close_focus()}
              onClick={() => onFocus()}
            />
          </Tooltip>
        </WorkbenchReviewBar>
      ) : null}
    </>
  );
}

function ChangeSummary({
  row,
  classes,
}: {
  row: PendingSuggestion;
  classes: readonly string[];
}) {
  const { op, delta } = row;
  const label = (name: string) => (
    <ClassLabel key={name} classes={classes} name={name} />
  );
  const arrow = (
    <Text as="span" type="tertiary" className="inline-flex items-center">
      <Icon icon={ArrowRight} size={12} />
    </Text>
  );
  const line = (children: ReactNode) => (
    <Flexbox horizontal align="center" gap={6} wrap="wrap">
      {children}
    </Flexbox>
  );
  const before = delta.before[0]?.class;
  const after = delta.after[0]?.class;
  switch (op.type) {
    case "add":
      return line(label(op.box.class));
    case "update":
      return before && after && before !== after
        ? line(
            <>
              {label(before)}
              {arrow}
              {label(after)}
            </>,
          )
        : after
          ? line(label(after))
          : null;
    case "remove":
      return before ? line(label(before)) : null;
    case "merge":
      return line(
        <>
          <Text as="span" size="sm">
            {m.ai_merge_count({ count: op.sourceBoxIds.length })}
          </Text>
          {arrow}
          {label(op.kept.class)}
        </>,
      );
    case "split":
      return line(
        <>
          {before ? label(before) : null}
          {arrow}
          <Text as="span" size="sm">
            {m.ai_split_count({ count: op.boxes.length })}
          </Text>
          {[...new Set(op.boxes.map((box) => box.class))].map(label)}
        </>,
      );
    case "flag":
      return before ? line(label(before)) : null;
  }
}
