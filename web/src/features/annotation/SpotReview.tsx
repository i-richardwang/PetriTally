import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState } from "react";

import { locationFlag } from "../../domain/annotation/changesets";
import { type getChangesets, getSpotCrop } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { Button } from "../../ui/kit/Button";
import { Card } from "../../ui/kit/Card";
import { Text } from "../../ui/kit/Text";
import { classLabel } from "../../ui/model-names";
import { formatCount } from "../../ui/numbers";
import { PageSection } from "../../ui/Page";

type Detail = NonNullable<Awaited<ReturnType<typeof getChangesets>>["detail"]>;
export function SpotReview({
  operationLabel,
  row,
  detail,
  classes,
  busy,
  decide,
}: {
  operationLabel: string;
  row: Detail["ops"][number];
  detail: Detail;
  classes: string[];
  busy: boolean;
  decide: (kind: "apply" | "reject" | "revert", c?: string) => void;
}) {
  const [crop, setCrop] = useState<Awaited<
      ReturnType<typeof getSpotCrop>
    > | null>(null),
    [failed, setFailed] = useState(false),
    [before, setBefore] = useState(false);
  const navigate = useNavigate(),
    id = detail.batch.id,
    opId = row.id;
  useEffect(() => {
    let active = true;
    getSpotCrop({ data: { id, opId } }).then(
      (r) => {
        if (active) setCrop(r);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, opId]);
  const member = detail.memberships.find((m) => m.imageId === row.imageId),
    cell = detail.cells.find((c) => c.imageId === row.imageId);
  const open = () =>
    member
      ? void navigate({
          to: "/datasets/$dataset/$digest",
          params: { dataset: member.datasetId, digest: row.imageId },
        })
      : cell
        ? void navigate({
            to: "/experiments/$experiment/$unit",
            params: { experiment: cell.experiment, unit: cell.unit },
            search: { observation: cell.observation },
          })
        : void navigate({
            to: "/models/$model/images/$digest",
            params: { model: detail.batch.modelId, digest: row.imageId },
          });
  const pending = detail.batch.frozen && row.status === "pending";
  const canAccept = pending && !locationFlag(row.op);
  const editable = canAccept && row.delta.after.length === 1;
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.repeat ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      (event.target instanceof Element &&
        event.target.closest(
          "input,textarea,select,button,[role=listbox],[role=dialog]",
        ))
    )
      return;
    if (event.key.toLowerCase() === "o") open();
    else if (!crop || busy) return;
    else if (event.key === " ") setBefore(true);
    else if (canAccept && event.key === "Enter") decide("apply");
    else if (pending && event.key === "Backspace") decide("reject");
    else if (
      editable &&
      /^[1-9]$/.test(event.key) &&
      classes[Number(event.key) - 1]
    )
      decide("apply", classes[Number(event.key) - 1]);
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const down = (event: KeyboardEvent) => onKeyDown(event);
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") setBefore(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);
  return (
    <PageSection title={m.batch_spot()}>
      <Card>
        <Text type="secondary">
          {operationLabel} {row.op.reason && `· ${row.op.reason}`}
        </Text>
        {crop ? (
          <img
            alt={before ? m.batch_before() : m.batch_after()}
            className="max-w-full self-start"
            src={`data:image/png;base64,${before ? crop.before : crop.after}`}
          />
        ) : (
          <Text type="secondary">
            {failed ? m.batch_failed() : m.batch_loading()}
          </Text>
        )}
        <div className="flex flex-wrap gap-2">
          {canAccept && (
            <Button disabled={!crop || busy} onClick={() => decide("apply")}>
              {m.batch_accept()}
            </Button>
          )}
          {pending && (
            <Button disabled={!crop || busy} onClick={() => decide("reject")}>
              {locationFlag(row.op) ? m.batch_dismiss_flag() : m.batch_reject()}
            </Button>
          )}
          {row.status === "applied" && (
            <Button disabled={!crop || busy} onClick={() => decide("revert")}>
              {m.batch_revert_one()}
            </Button>
          )}
          <Button onClick={() => setBefore(!before)}>{m.batch_blink()}</Button>
          <Button onClick={open}>{m.batch_open()}</Button>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            {classes.map((c, i) => (
              <Button
                key={c}
                disabled={!crop || busy}
                onClick={() => decide("apply", c)}
              >
                {formatCount(i + 1)} · {classLabel(c)}
              </Button>
            ))}
          </div>
        )}
      </Card>
    </PageSection>
  );
}
