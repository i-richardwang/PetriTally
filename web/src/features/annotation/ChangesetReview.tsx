import { ChevronDown, ChevronRight, ListTree, Maximize2 } from "lucide-react";
import { useState } from "react";

import { m } from "../../paraglide/messages";
import { PageMenu } from "../../ui/ActionsMenu";
import { ActionIcon } from "../../ui/kit/ActionIcon";
import { Button } from "../../ui/kit/Button";
import { DraggablePanel } from "../../ui/kit/DraggablePanel";
import { Drawer } from "../../ui/kit/Drawer";
import { Empty } from "../../ui/kit/Empty";
import { Flexbox } from "../../ui/kit/Flex";
import { useIsCompact } from "../../ui/kit/mediaQuery";
import { Status } from "../../ui/kit/Status";
import { Tag } from "../../ui/kit/Tag";
import { Text } from "../../ui/kit/Text";
import { ToggleGroup } from "../../ui/kit/ToggleGroup";
import { formatCount } from "../../ui/numbers";
import { Stepper } from "../../ui/Stepper";
import { ShellActions } from "../../ui/shell/Shell";
import {
  Workbench,
  WorkbenchFooter,
  WorkbenchStatus,
} from "../../ui/shell/Workbench";
import { splitLabel } from "../datasets/labels";
import {
  type Decision,
  useBatchCommands,
  useOpenImage,
} from "./batch-commands";
import { useReviewKeys } from "./keys";
import {
  acceptable,
  type BatchView,
  batchImages,
  type ChangeRow,
  changeCounts,
  changeLabel,
  decisionLabel,
  groupByImage,
  needsCheck,
  nextAfter,
  type Queue,
  queueOf,
  validationImages,
} from "./review-queue";
import { type CompareMode, SpotReview } from "./SpotReview";
import { TrialDialog } from "./TrialDialog";

/** A group of high-confidence changes on one image this long starts folded. */
const FOLDED_FROM = 8;
const QUEUE_WIDTH = { default: 340, min: 280, max: 480 };

/**
 * A batch reviewed change by change: its queue on the left, in three task
 * queues (to check, high-confidence, decided) grouped by image, and the
 * change chosen from it on the right, decided at the stage's foot or by key.
 * Deciding a pending change moves on to the next one in the same queue. The
 * top bar holds what acts on the whole batch: accepting every
 * high-confidence suggestion, a trial run (in the menu on narrow screens),
 * and in its menu reverting what was accepted and rejecting what is left.
 * The queue's head says how many of the batch's images sit in a validation
 * subset. On narrow screens the queue opens as a drawer from the footer.
 */
export function ChangesetReview({
  view,
  title,
  onWholeImage,
}: {
  view: BatchView;
  title: string;
  /** Switches an initial scan to its whole-image review. */
  onWholeImage?: () => void;
}) {
  const { detail, model } = view;
  const classes = model.classes;
  const commands = useBatchCommands(detail);
  const openImage = useOpenImage(detail);
  const compact = useIsCompact();
  const names = new Map(
    detail.images.map((image) => [image.imageId, image.filename]),
  );
  const val = validationImages(detail);

  const queues: Record<Queue, ChangeRow[]> = {
    check: [],
    certain: [],
    done: [],
  };
  for (const row of detail.ops) queues[queueOf(row)].push(row);
  const [queue, setQueue] = useState<Queue>(() =>
    queues.check.length ? "check" : queues.certain.length ? "certain" : "done",
  );
  const groups = groupByImage(queues[queue]);
  const ordered = groups.flatMap((group) => group.items);
  const [selected, setSelected] = useState<string | null>(null);
  const row =
    ordered.find((item) => item.id === selected) ?? ordered[0] ?? null;
  const at = row ? ordered.indexOf(row) : -1;
  const [mode, setMode] = useState<CompareMode>("side");
  const [holding, setHolding] = useState(false);
  const [trial, setTrial] = useState(false);
  const [drawer, setDrawer] = useState(false);

  const decided =
    detail.ops.length - queues.check.length - queues.certain.length;
  const unconfirmedScans = batchImages(detail).filter(
    (image) => image.coverage === "apply",
  ).length;
  const allDone =
    queues.check.length + queues.certain.length === 0 && unconfirmedScans === 0;
  const select = (id: string | null) => {
    setSelected(id);
    setDrawer(false);
  };
  const decide = async (
    target: ChangeRow,
    kind: Decision,
    reclassify?: string,
  ) => {
    const next = nextAfter(ordered, target.id);
    const result = await commands.decide(kind, {
      ids: [target.id],
      reclassify,
    });
    if (!result.ok) return;
    // The last change to check decided, the high-confidence ones come up.
    if (
      next === null &&
      queue === "check" &&
      target.status === "pending" &&
      queues.certain.length
    ) {
      setQueue("certain");
      setSelected(null);
    } else setSelected(next);
  };
  const step = (offset: number) => {
    const target = ordered[at + offset];
    return target ? () => setSelected(target.id) : undefined;
  };
  const previous = step(-1),
    next = step(1);
  const frozen = detail.batch.frozen;
  const canAccept = !!row && frozen && acceptable(row);
  const pending = !!row && frozen && row.status === "pending";
  const single = canAccept && row.delta.after.length === 1;
  const idle = !commands.busy;

  useReviewKeys({
    accept: canAccept && idle ? () => decide(row, "apply") : undefined,
    reject:
      row && idle && pending
        ? () => decide(row, "reject")
        : row && idle && row.status === "applied"
          ? () => decide(row, "revert")
          : undefined,
    previous,
    next,
    open: row ? () => openImage(row.imageId) : undefined,
    reclassify:
      single && idle
        ? (index) => {
            const name = classes[index];
            if (name) void decide(row, "apply", name);
          }
        : undefined,
    space: mode === "blink" ? setHolding : undefined,
  });

  const queuePanel = (
    <QueuePanel
      queue={queue}
      onQueueChange={(value) => {
        setQueue(value);
        setSelected(null);
      }}
      counts={{
        check: queues.check.length,
        certain: queues.certain.length,
        done: queues.done.length,
      }}
      groups={groups}
      names={names}
      validation={val}
      selected={row?.id ?? null}
      onSelect={select}
      busy={commands.busy}
      onAcceptImage={(rows) =>
        void commands.decide("apply", { ids: rows.map((item) => item.id) })
      }
      onOpenImage={(imageId) => void openImage(imageId)}
      detail={detail}
    />
  );

  return (
    <Workbench title={title}>
      <WorkbenchStatus>
        <Status tone={allDone ? "success" : "warning"}>
          {detail.ops.length === 0 && unconfirmedScans > 0
            ? m.batch_progress_scan()
            : m.batch_progress({
                done: formatCount(decided),
                total: formatCount(detail.ops.length),
              })}
        </Status>
      </WorkbenchStatus>
      <ShellActions>
        {compact ? null : (
          <Button disabled={!frozen} onClick={() => setTrial(true)}>
            {m.batch_trial()}
          </Button>
        )}
        {commands.certain > 0 ? (
          <Button
            type="primary"
            disabled={!frozen || commands.busy}
            onClick={commands.acceptCertain}
          >
            {m.batch_accept_certain({ count: commands.certain })}
          </Button>
        ) : null}
        <PageMenu
          label={m.item_actions({ name: title })}
          items={commands.menu({
            onTrial: compact && frozen ? () => setTrial(true) : undefined,
            extra: onWholeImage
              ? [
                  {
                    key: "image",
                    icon: Maximize2,
                    label: m.batch_view_image(),
                    onClick: onWholeImage,
                  },
                ]
              : [],
          })}
        />
      </ShellActions>
      <div className="flex min-h-0 min-w-0 flex-1">
        {compact ? (
          <Drawer
            open={drawer}
            placement="left"
            width={QUEUE_WIDTH.default}
            title={m.batch_queue()}
            onClose={() => setDrawer(false)}
          >
            {queuePanel}
          </Drawer>
        ) : (
          <DraggablePanel
            aria-label={m.batch_queue()}
            placement="left"
            defaultWidth={QUEUE_WIDTH.default}
            minWidth={QUEUE_WIDTH.min}
            maxWidth={QUEUE_WIDTH.max}
            expand
          >
            <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-container">
              {queuePanel}
            </div>
          </DraggablePanel>
        )}
        {row ? (
          <SpotReview
            key={row.id + row.status}
            row={row}
            detail={detail}
            classes={classes}
            imageName={names.get(row.imageId) ?? ""}
            validation={val.has(row.imageId)}
            busy={commands.busy}
            mode={mode}
            onModeChange={(nextMode) => {
              setMode(nextMode);
              if (nextMode !== "blink") setHolding(false);
            }}
            showBefore={holding}
            decide={(kind, reclassify) => decide(row, kind, reclassify)}
            onOpen={() => openImage(row.imageId)}
          />
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center bg-container p-6">
            {allDone ? (
              <Empty
                type="page"
                title={m.batch_all_done()}
                description={m.batch_all_done_description()}
              />
            ) : detail.ops.length === 0 && unconfirmedScans > 0 ? (
              <Empty
                type="page"
                title={m.batch_progress_scan()}
                description={m.batch_confirm_clean_content()}
                action={
                  onWholeImage ? (
                    <Button onClick={onWholeImage}>
                      {m.batch_view_image()}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <Empty
                type="page"
                title={m.batch_select_item()}
                description={m.batch_select_item_description()}
              />
            )}
          </div>
        )}
      </div>
      <WorkbenchFooter label={m.batch_queue()}>
        {compact ? (
          <Button size="small" icon={ListTree} onClick={() => setDrawer(true)}>
            {m.batch_queue()}
          </Button>
        ) : null}
        <Stepper
          previous={{ label: m.batch_previous(), onClick: previous }}
          next={{ label: m.batch_next(), onClick: next }}
        >
          {m.ui_step_position({
            index: Math.max(at + 1, 0),
            total: ordered.length,
          })}
        </Stepper>
      </WorkbenchFooter>
      <TrialDialog
        open={trial}
        onClose={() => setTrial(false)}
        detail={detail}
      />
    </Workbench>
  );
}

function QueuePanel({
  queue,
  onQueueChange,
  counts,
  groups,
  names,
  validation,
  selected,
  onSelect,
  busy,
  onAcceptImage,
  onOpenImage,
  detail,
}: {
  queue: Queue;
  onQueueChange: (queue: Queue) => void;
  counts: Record<Queue, number>;
  groups: ReturnType<typeof groupByImage>;
  names: Map<string, string>;
  validation: Set<string>;
  selected: string | null;
  onSelect: (id: string) => void;
  busy: boolean;
  onAcceptImage: (rows: ChangeRow[]) => void;
  onOpenImage: (imageId: string) => void;
  detail: BatchView["detail"];
}) {
  const empty = {
    check: m.batch_tab_check_empty,
    certain: m.batch_tab_certain_empty,
    done: m.batch_tab_done_empty,
  }[queue];
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="min-w-0 overflow-x-auto">
        <ToggleGroup
          aria-label={m.batch_queue()}
          variant="outlined"
          value={queue}
          options={[
            {
              value: "check",
              label: m.batch_tab_check({ count: counts.check }),
            },
            {
              value: "certain",
              label: m.batch_tab_certain({ count: counts.certain }),
            },
            { value: "done", label: m.batch_tab_done({ count: counts.done }) },
          ]}
          onChange={onQueueChange}
        />
      </div>
      {validation.size > 0 ? (
        <div>
          <Tag size="small" color="warning">
            {m.batch_validation_images({ count: validation.size })}
          </Tag>
        </div>
      ) : null}
      {groups.length === 0 ? (
        <Empty title={empty()} />
      ) : (
        groups.map((group) => (
          <ImageGroup
            key={`${queue}:${group.imageId}`}
            queue={queue}
            rows={group.items}
            name={names.get(group.imageId) ?? ""}
            validation={validation.has(group.imageId)}
            selected={selected}
            onSelect={onSelect}
            busy={busy}
            onAccept={() => onAcceptImage(group.items)}
            onOpen={() => onOpenImage(group.imageId)}
            detail={detail}
          />
        ))
      )}
    </div>
  );
}

/** One image's changes in a queue: its name and what they add, change and remove over the changes, folding away. */
function ImageGroup({
  queue,
  rows,
  name,
  validation,
  selected,
  onSelect,
  busy,
  onAccept,
  onOpen,
  detail,
}: {
  queue: Queue;
  rows: ChangeRow[];
  name: string;
  validation: boolean;
  selected: string | null;
  onSelect: (id: string) => void;
  busy: boolean;
  onAccept: () => void;
  onOpen: () => void;
  detail: BatchView["detail"];
}) {
  const holdsSelected = rows.some((row) => row.id === selected);
  // A reader's fold or unfold holds until a change of the group comes on
  // view that was not on view when they made it.
  const [folding, setFolding] = useState<{
    open: boolean;
    selected: string | null;
  } | null>(null);
  const open =
    folding && !(holdsSelected && folding.selected !== selected)
      ? folding.open
      : holdsSelected || queue !== "certain" || rows.length < FOLDED_FROM;
  const counts = changeCounts(rows);
  return (
    <section className="flex flex-col gap-1 border-b pb-2">
      <div className="flex items-center gap-1">
        <Button
          type="text"
          size="small"
          icon={open ? ChevronDown : ChevronRight}
          aria-expanded={open}
          className="min-w-0 flex-1 justify-start"
          onClick={() => setFolding({ open: !open, selected })}
        >
          <Text as="span" ellipsis weight="medium">
            {name}
          </Text>
        </Button>
        {validation ? (
          <Tag size="small" color="warning">
            {splitLabel("val")}
          </Tag>
        ) : null}
        <ActionIcon
          icon={Maximize2}
          size="small"
          title={m.batch_open()}
          onClick={onOpen}
        />
      </div>
      <Flexbox horizontal align="center" gap={8} wrap="wrap" className="ps-7">
        {counts.added ? (
          <Text as="span" size="sm" type="secondary">
            {m.batch_added_count({ count: counts.added })}
          </Text>
        ) : null}
        {counts.changed ? (
          <Text as="span" size="sm" type="secondary">
            {m.batch_changed_count({ count: counts.changed })}
          </Text>
        ) : null}
        {counts.removed ? (
          <Text as="span" size="sm" type="secondary">
            {m.batch_removed_count({ count: counts.removed })}
          </Text>
        ) : null}
        {queue === "certain" ? (
          <Button size="small" type="text" disabled={busy} onClick={onAccept}>
            {m.batch_accept_image({ count: rows.length })}
          </Button>
        ) : null}
      </Flexbox>
      {open
        ? rows.map((row) => (
            <Button
              key={row.id}
              type="text"
              size="small"
              block
              aria-pressed={row.id === selected}
              className="justify-start ps-7"
              onClick={() => onSelect(row.id)}
            >
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <Text as="span" ellipsis>
                  {changeLabel(row)}
                </Text>
                {row.status === "pending" && needsCheck(row) ? (
                  <Text as="span" size="sm" type="warning">
                    {row.op.type === "flag"
                      ? m.batch_flag()
                      : row.conflict
                        ? m.batch_conflict_title()
                        : m.batch_uncertain()}
                  </Text>
                ) : null}
                {row.status !== "pending" ? (
                  <Text as="span" size="sm" type="tertiary">
                    {decisionLabel(row, detail)}
                  </Text>
                ) : null}
              </span>
            </Button>
          ))
        : null}
    </section>
  );
}
