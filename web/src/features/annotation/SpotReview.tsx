import { ArrowRight, Maximize2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { getSpotCrop } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { Alert } from "../../ui/kit/Alert";
import { Button } from "../../ui/kit/Button";
import { Figure } from "../../ui/kit/Figure";
import { Flexbox } from "../../ui/kit/Flex";
import { Hotkey } from "../../ui/kit/Hotkey";
import { Icon } from "../../ui/kit/Icon";
import { Skeleton } from "../../ui/kit/Skeleton";
import { Status } from "../../ui/kit/Status";
import { Tag } from "../../ui/kit/Tag";
import { Text } from "../../ui/kit/Text";
import { ToggleGroup } from "../../ui/kit/ToggleGroup";
import { splitLabel } from "../datasets/labels";
import type { Decision } from "./batch-commands";
import { ClassLabel } from "./ClassLabel";
import {
  acceptable,
  type BatchDetail,
  type ChangeRow,
  changeLabel,
  conflictLabel,
  decisionLabel,
} from "./review-queue";

export type CompareMode = "side" | "blink";

type Crop = Awaited<ReturnType<typeof getSpotCrop>>;

/**
 * One change under review: what it does, in classes, with the AI's reason
 * and the image it is on; a conflict that stops it being accepted; its place
 * before and after, side by side or blinking in one frame while Space is
 * held; and the decisions over it at the foot, each with its key.
 */
export function SpotReview({
  row,
  detail,
  classes,
  imageName,
  validation,
  busy,
  mode,
  onModeChange,
  showBefore,
  decide,
  onOpen,
}: {
  row: ChangeRow;
  detail: BatchDetail;
  classes: readonly string[];
  imageName: string;
  validation: boolean;
  busy: boolean;
  mode: CompareMode;
  onModeChange: (mode: CompareMode) => void;
  /** Space is held: the blinking frame shows the place before the change. */
  showBefore: boolean;
  decide: (kind: Decision, reclassify?: string) => unknown;
  onOpen: () => unknown;
}) {
  const [crop, setCrop] = useState<Crop | null>(null);
  const [failed, setFailed] = useState(false);
  const id = detail.batch.id,
    opId = row.id;
  useEffect(() => {
    let active = true;
    getSpotCrop({ data: { id, opId } }).then(
      (result) => {
        if (active) setCrop(result);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, opId]);

  const pending = detail.batch.frozen && row.status === "pending";
  const canAccept = detail.batch.frozen && acceptable(row);
  const single = canAccept && row.delta.after.length === 1;
  const proposed = single ? row.delta.after[0]!.class : null;
  const flag = row.op.type === "flag";
  const ready = !busy;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-container">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6 max-mobile:p-4">
        <header className="flex flex-col gap-2">
          <Flexbox horizontal align="center" gap={8} wrap="wrap">
            <Text size="lg" weight="medium">
              {changeLabel(row)}
            </Text>
            {row.op.uncertain ? (
              <Tag size="small" color="warning">
                {m.batch_uncertain()}
              </Tag>
            ) : null}
            {row.status !== "pending" ? (
              <Status
                tone={
                  row.status === "applied"
                    ? "success"
                    : row.status === "rejected"
                      ? "neutral"
                      : "warning"
                }
              >
                {decisionLabel(row, detail)}
              </Status>
            ) : null}
          </Flexbox>
          <Change row={row} classes={classes} />
          {row.op.reason ? <Text type="secondary">{row.op.reason}</Text> : null}
          <Flexbox horizontal align="center" gap={8} wrap="wrap">
            <Text size="sm" type="tertiary" ellipsis>
              {imageName}
            </Text>
            {validation ? (
              <Tag size="small" color="warning">
                {splitLabel("val")}
              </Tag>
            ) : null}
          </Flexbox>
        </header>
        {pending && row.conflict ? (
          <Alert
            type="warning"
            title={m.batch_conflict_title()}
            description={conflictLabel(row.conflict)}
          />
        ) : null}
        <Flexbox horizontal align="center" gap={8}>
          <ToggleGroup
            aria-label={m.batch_compare()}
            variant="outlined"
            value={mode}
            options={[
              { value: "side", label: m.batch_compare_side() },
              {
                value: "blink",
                label: m.batch_compare_blink(),
                hotkey: "space",
              },
            ]}
            onChange={onModeChange}
          />
        </Flexbox>
        <Comparison
          crop={crop}
          failed={failed}
          mode={mode}
          showBefore={showBefore}
        />
      </div>
      <footer className="flex flex-none flex-wrap items-center gap-2 border-t bg-container px-4 py-3">
        {canAccept ? (
          <Button
            type="primary"
            disabled={!ready}
            onClick={() => decide("apply")}
          >
            {m.batch_accept()}
            <Hotkey compact keys="enter" />
          </Button>
        ) : null}
        {pending ? (
          <Button disabled={!ready} onClick={() => decide("reject")}>
            {flag ? m.batch_dismiss_flag() : m.batch_reject()}
            <Hotkey compact keys="backspace" />
          </Button>
        ) : null}
        {row.status === "applied" ? (
          <Button disabled={!ready} onClick={() => decide("revert")}>
            {m.batch_revert_one()}
            <Hotkey compact keys="backspace" />
          </Button>
        ) : null}
        {single ? (
          <fieldset
            aria-label={m.batch_reclassify()}
            className="m-0 flex flex-wrap items-center gap-1 border-0 p-0"
          >
            {classes.slice(0, 9).map((name, index) => (
              <Button
                key={name}
                size="small"
                type={name === proposed ? "default" : "text"}
                aria-pressed={name === proposed}
                disabled={!ready}
                onClick={() => decide("apply", name)}
              >
                <ClassLabel classes={classes} name={name} />
                <Hotkey compact keys={String(index + 1)} />
              </Button>
            ))}
          </fieldset>
        ) : null}
        <span className="flex-1" />
        <Button size="small" icon={Maximize2} onClick={() => onOpen()}>
          {m.batch_open()}
          <Hotkey compact keys="o" />
        </Button>
      </footer>
    </div>
  );
}

/** What a change does, in the classes of the boxes before and after it. */
function Change({
  row,
  classes,
}: {
  row: ChangeRow;
  classes: readonly string[];
}) {
  const { op, delta } = row;
  const label = (name: string) => (
    <ClassLabel key={name} classes={classes} name={name} />
  );
  const arrow = <Icon icon={ArrowRight} size={14} />;
  const line = (children: ReactNode) => (
    <Flexbox horizontal align="center" gap={8} wrap="wrap">
      {children}
    </Flexbox>
  );
  const before = delta.before[0]?.class,
    after = delta.after[0]?.class;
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
          <Text>{m.batch_merge_count({ count: op.sourceBoxIds.length })}</Text>
          {arrow}
          {label(op.kept.class)}
        </>,
      );
    case "split":
      return line(
        <>
          {before ? label(before) : null}
          {arrow}
          <Text>{m.batch_split_count({ count: op.boxes.length })}</Text>
          {[...new Set(op.boxes.map((box) => box.class))].map(label)}
        </>,
      );
    case "flag":
      return before ? line(label(before)) : null;
  }
}

/** The place before and after the change, two frames side by side or one that blinks. */
function Comparison({
  crop,
  failed,
  mode,
  showBefore,
}: {
  crop: Crop | null;
  failed: boolean;
  mode: CompareMode;
  showBefore: boolean;
}) {
  const caption = (side: "before" | "after") =>
    side === "before" ? m.batch_before() : m.batch_after();
  if (!crop)
    return failed ? (
      <Alert type="error" title={m.batch_crop_failed()} />
    ) : (
      <div
        aria-busy="true"
        className="grid grid-cols-2 gap-4 max-mobile:grid-cols-1"
      >
        <Figure caption={caption("before")}>
          <Skeleton aria-hidden />
        </Figure>
        <Figure caption={caption("after")}>
          <Skeleton aria-hidden />
        </Figure>
        <output aria-live="polite" className="sr-only">
          {m.batch_loading()}
        </output>
      </div>
    );
  const frame = (side: "before" | "after") => (
    <Figure caption={caption(side)}>
      <img alt={caption(side)} src={`data:image/png;base64,${crop[side]}`} />
    </Figure>
  );
  return mode === "side" ? (
    <div className="grid grid-cols-2 gap-4 max-mobile:grid-cols-1">
      {frame("before")}
      {frame("after")}
    </div>
  ) : (
    frame(showBefore ? "before" : "after")
  );
}
