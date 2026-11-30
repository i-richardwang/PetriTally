import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import {
  classifyImageScope,
  locationFlag,
  type Permission,
  requiredPermissions,
  type ScopeFilter,
  scanCoverageAction,
} from "../../domain/annotation/changesets";
import { DEFAULT_TRAINING_PRESET_ID } from "../../domain/training/recipes";
import {
  createAnnotationGrant,
  type getChangesets,
  removeAnnotationGrant,
  updateChangeset,
} from "../../functions/changesets";
import { createTrainingRun } from "../../functions/training";
import { m } from "../../paraglide/messages";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { Button } from "../../ui/kit/Button";
import { Card } from "../../ui/kit/Card";
import { Empty } from "../../ui/kit/Empty";
import { Form } from "../../ui/kit/Form";
import { InputNumber } from "../../ui/kit/Input";
import { Select } from "../../ui/kit/Select";
import { Status } from "../../ui/kit/Status";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { Text } from "../../ui/kit/Text";
import { formatList } from "../../ui/lists";
import { formatCount } from "../../ui/numbers";
import { PageSection } from "../../ui/Page";
import { splitLabel } from "../datasets/labels";
import { SpotReview } from "./SpotReview";

type Data = Awaited<ReturnType<typeof getChangesets>>;
type Detail = NonNullable<Data["detail"]>;
type Row = Detail["ops"][number];
const types = {
  add: m.batch_add,
  update: m.batch_update,
  remove: m.batch_remove,
  merge: m.batch_merge,
  split: m.batch_split,
  flag: m.batch_flag,
};
const conflicts: Record<string, () => string> = {
  "scope-shared": m.batch_scope_shared,
  "scope-outside": m.batch_scope_outside,
  "pending-overlap": m.batch_competing,
  "later-edit": m.batch_later,
  "source-changed": m.batch_later,
  "class-unavailable": m.batch_class_conflict,
  "site-occupied": m.batch_occupied,
  "id-occupied": m.batch_occupied,
};
const states = {
  pending: m.batch_pending,
  applied: m.batch_applied,
  rejected: m.batch_rejected,
  reverted: m.batch_reverted,
};
const certain = (row: Row) => !row.op.uncertain && row.op.type !== "flag";
function permissionLabel(p: Permission) {
  return p === "update-class"
    ? m.batch_class()
    : p === "update-bbox"
      ? m.batch_geometry()
      : types[p]();
}
export function ChangesetReview({
  data,
  select,
}: {
  data: Data;
  select: (id: string) => void;
}) {
  const detail = data.detail;
  if (!detail) return <Empty title={m.batch_empty()} />;
  return (
    <>
      <Select
        aria-label={m.batch_review()}
        value={detail.batch.id}
        onChange={select}
        options={data.list.map((b) => ({
          value: b.id,
          label: b.title || m.batch_sweep({ id: b.id.slice(0, 8) }),
        }))}
      />
      <Batch
        key={detail.batch.id}
        detail={detail}
        classes={data.classes}
        grants={data.grants}
      />
    </>
  );
}
function Batch({
  detail,
  classes,
  grants,
}: {
  detail: Detail;
  classes: string[];
  grants: Data["grants"];
}) {
  const navigate = useNavigate();
  const { batch, memberships, ops } = detail,
    action = useAsyncAction();
  const [kind, setKind] = useState("all"),
    [certainty, setCertainty] = useState("all"),
    [conflict, setConflict] = useState("all"),
    [split, setSplit] = useState("all");
  const sets = [...new Map(memberships.map((m) => [m.datasetId, m])).values()];
  const [dataset, setDataset] = useState(() =>
    sets.length === 1 &&
    detail.images.every((image) =>
      memberships.some((m) => m.imageId === image.imageId),
    )
      ? sets[0]!.datasetId
      : "",
  );
  const trialSplit = split === "val" || split === "train" ? split : undefined;
  const scope: ScopeFilter = {
    datasetId: dataset || null,
    split: trialSplit ?? null,
  };
  const byImage = new Map<string, typeof memberships>();
  for (const member of memberships) {
    const group = byImage.get(member.imageId);
    if (group) group.push(member);
    else byImage.set(member.imageId, [member]);
  }
  const imageScope = (id: string) =>
    classifyImageScope(byImage.get(id) ?? [], scope);
  const matching = ops.filter(
    (row) =>
      (kind === "all" || row.op.type === kind) &&
      (certainty === "all" || (certainty === "certain") === certain(row)) &&
      (conflict === "all" || (conflict === "conflict") === !!row.conflict),
  );
  const filtered = matching.filter(
    (row) => imageScope(row.imageId) === "exclusive",
  );
  const shared = matching.filter((row) => imageScope(row.imageId) === "shared");
  const pending = filtered.filter((o) => o.status === "pending"),
    applied = filtered.filter((o) => o.status === "applied");
  const [selected, setSelected] = useState("");
  const row =
    filtered.find((r) => r.id === selected) ?? pending[0] ?? filtered[0];
  const adoptable = pending.filter((o) => !locationFlag(o.op));
  const allowed = [
    ...new Set(
      filtered.flatMap((o) => requiredPermissions(o.op, o.delta.before)),
    ),
  ];
  const [chosenCap, setChosenCap] = useState<number | null>(null);
  const cap =
    chosenCap ?? Math.max(1, Math.min(10000, filtered.filter(certain).length));
  const grant = grants.find(
    (g) =>
      g.datasetId === scope.datasetId &&
      g.split === scope.split &&
      g.instructionsHash === batch.instructionsHash &&
      allowed.length === g.allowed.length &&
      allowed.every((p) => g.allowed.includes(p)),
  );
  const wholeBatchInScope =
    kind === "all" &&
    certainty === "all" &&
    conflict === "all" &&
    detail.images.length > 0 &&
    detail.images.every((image) => imageScope(image.imageId) === "exclusive");
  const scanActions = wholeBatchInScope
    ? detail.images.map((image) =>
        scanCoverageAction(
          image,
          ops.filter((op) => op.imageId === image.imageId),
        ),
      )
    : [];
  const emptyScan = scanActions.includes("apply");
  const adoptedCoverage = scanActions.includes("revert");
  const mutate = (
    kind: "apply" | "reject" | "revert",
    ids?: string[],
    reclassify?: string,
    applyScope?: ScopeFilter,
  ) =>
    action.run(
      () =>
        updateChangeset({
          data: {
            id: batch.id,
            kind,
            ids,
            reclassify,
            ...(applyScope && { scope: applyScope }),
          },
        }),
      m.batch_failed(),
    );
  const options = (items: [string, string][]) => [
    { value: "all", label: m.dataset_state_all() },
    ...items.map(([value, label]) => ({ value, label })),
  ];
  return (
    <>
      <PageSection title={m.batch_impact()}>
        <Card>
          <Text type="secondary">
            {m.batch_counts({
              images: formatCount(detail.images.length),
              cells: formatCount(detail.cells.length),
              ops: formatCount(ops.length),
            })}
          </Text>
          {sets.map((d) => (
            <Text key={d.datasetId}>
              {m.batch_members({
                name: d.name,
                train: formatCount(
                  memberships.filter(
                    (m) => m.datasetId === d.datasetId && m.split === "train",
                  ).length,
                ),
                val: formatCount(
                  memberships.filter(
                    (m) => m.datasetId === d.datasetId && m.split === "val",
                  ).length,
                ),
                unassigned: formatCount(
                  memberships.filter(
                    (m) => m.datasetId === d.datasetId && !m.split,
                  ).length,
                ),
              })}
            </Text>
          ))}
          <Text type="secondary">{m.batch_snapshots()}</Text>
        </Card>
      </PageSection>
      <PageSection title={m.batch_operations()}>
        <Card>
          <div className="grid grid-cols-5 gap-2 max-mobile:grid-cols-2">
            <Form.Field label={m.batch_type()}>
              <Select
                aria-label={m.batch_type()}
                value={kind}
                onChange={setKind}
                options={options(
                  Object.entries(types).map(([k, label]) => [k, label()]),
                )}
              />
            </Form.Field>
            <Form.Field label={m.batch_certainty()}>
              <Select
                aria-label={m.batch_certainty()}
                value={certainty}
                onChange={setCertainty}
                options={options([
                  ["certain", m.batch_certain()],
                  ["uncertain", m.batch_uncertain()],
                ])}
              />
            </Form.Field>
            <Form.Field label={m.batch_conflicts()}>
              <Select
                aria-label={m.batch_conflicts()}
                value={conflict}
                onChange={setConflict}
                options={options([
                  ["conflict", m.batch_conflicts()],
                  ["clear", m.batch_clear()],
                ])}
              />
            </Form.Field>
            {sets.length > 0 && (
              <Form.Field label={m.batch_dataset()}>
                <Select
                  aria-label={m.batch_dataset()}
                  value={dataset}
                  onChange={(value) => {
                    setDataset(value);
                    if (!value) setSplit("all");
                  }}
                  options={[
                    { label: m.batch_whole_model(), value: "" },
                    ...sets.map((d) => ({ label: d.name, value: d.datasetId })),
                  ]}
                />
              </Form.Field>
            )}
            <Form.Field label={m.image_split()}>
              <Select
                disabled={!dataset}
                aria-label={m.image_split()}
                value={split}
                onChange={setSplit}
                options={options([
                  ["train", splitLabel("train")],
                  ["val", splitLabel("val")],
                ])}
              />
            </Form.Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={
                action.busy ||
                !batch.frozen ||
                (!adoptable.length && !emptyScan)
              }
              onClick={() =>
                void mutate(
                  "apply",
                  emptyScan ? undefined : adoptable.map((o) => o.id),
                  undefined,
                  scope,
                )
              }
            >
              {emptyScan && !adoptable.length
                ? m.batch_confirm_scan()
                : m.batch_apply({ count: formatCount(adoptable.length) })}
            </Button>
            <Button
              disabled={action.busy || (!applied.length && !adoptedCoverage)}
              onClick={() =>
                void mutate(
                  "revert",
                  adoptedCoverage ? undefined : applied.map((o) => o.id),
                )
              }
            >
              {(adoptedCoverage || emptyScan) && !applied.length
                ? m.batch_undo_scan()
                : m.batch_revert({ count: formatCount(applied.length) })}
            </Button>
            <Button
              disabled={action.busy || !dataset || !batch.frozen}
              onClick={() =>
                void action.run(
                  () =>
                    createTrainingRun({
                      data: {
                        dataset,
                        presetId: DEFAULT_TRAINING_PRESET_ID,
                        overrides: {},
                        targetWorkerId: null,
                        overlay: {
                          changesetId: batch.id,
                          split: trialSplit,
                          opIds: [...pending, ...applied].map((o) => o.id),
                        },
                      },
                    }),
                  m.batch_failed(),
                  {
                    onSuccess: (run) =>
                      navigate({
                        to: "/datasets/$dataset/runs/$runId",
                        params: { dataset, runId: run.id },
                      }),
                  },
                )
              }
            >
              {m.batch_trial({
                split: trialSplit
                  ? splitLabel(trialSplit)
                  : m.dataset_state_all(),
              })}
            </Button>
          </div>
          <Form.Group title={m.batch_grants()} collapsible>
            <div className="flex flex-wrap items-end gap-3 py-2">
              {!grant && (
                <Form.Field label={m.batch_cap()}>
                  <InputNumber
                    aria-label={m.batch_cap()}
                    value={cap}
                    min={1}
                    max={10000}
                    onChange={setChosenCap}
                  />
                </Form.Field>
              )}
              <Text type="secondary">
                {m.batch_permissions({
                  operations: formatList(allowed.map(permissionLabel)),
                })}
              </Text>
              {batch.frozen && (
                <Button
                  disabled={action.busy || !allowed.length}
                  onClick={() =>
                    void action.run(
                      () =>
                        grant
                          ? removeAnnotationGrant({ data: grant.id })
                          : createAnnotationGrant({
                              data: {
                                modelId: batch.modelId,
                                instructionsHash: batch.instructionsHash,
                                ...scope,
                                allowed,
                                cap,
                              },
                            }),
                      m.batch_failed(),
                    )
                  }
                >
                  {grant
                    ? m.batch_revoke({ count: formatCount(grant.remaining) })
                    : m.batch_authorize({ count: formatCount(cap) })}
                </Button>
              )}
            </div>
          </Form.Group>
        </Card>
        {shared.length > 0 && (
          <Card>
            <div className="flex flex-col gap-2">
              <Text>{m.batch_scope_shared()}</Text>
              <div className="flex flex-col gap-1">
                {shared.map((row) => (
                  <Text key={row.id} size="sm" type="secondary">
                    {types[row.op.type]()} · {row.imageId.slice(0, 8)} ·{" "}
                    {formatList(
                      (byImage.get(row.imageId) ?? []).map((member) =>
                        member.split
                          ? `${member.name} (${splitLabel(member.split)})`
                          : member.name,
                      ),
                    )}
                  </Text>
                ))}
              </div>
              <div>
                <Button
                  onClick={() => {
                    setDataset("");
                    setSplit("all");
                  }}
                >
                  {m.batch_switch_whole_model()}
                </Button>
              </div>
            </div>
          </Card>
        )}
        {row && (
          <SpotReview
            operationLabel={types[row.op.type]()}
            key={row.id + row.status}
            row={row}
            detail={detail}
            classes={classes}
            busy={action.busy}
            decide={async (kind, c) => {
              const result = await mutate(kind, [row.id], c);
              if (result.ok) setSelected("");
            }}
          />
        )}
        <Table
          size="small"
          narrow="cards"
          empty={
            filtered.length ? undefined : <Empty title={m.batch_no_matches()} />
          }
        >
          <TableHeader>
            <TableRow>
              <TableHead>{m.batch_type()}</TableHead>
              <TableHead>{m.status_label()}</TableHead>
              <TableHead>{m.batch_certainty()}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((o) => (
              <TableRow
                key={o.id}
                data-state={row?.id === o.id ? "selected" : undefined}
              >
                <TableCell cellSlot="title">
                  <Button
                    type="text"
                    aria-pressed={row?.id === o.id}
                    onClick={() => setSelected(o.id)}
                  >
                    {types[o.op.type]()} · {o.imageId.slice(0, 8)}
                  </Button>
                  {o.op.reason && (
                    <Text size="sm" type="secondary">
                      {o.op.reason}
                    </Text>
                  )}
                </TableCell>
                <TableCell cellLabel={m.status_label()}>
                  <Status tone={o.status === "applied" ? "success" : "neutral"}>
                    {o.status === "applied" &&
                    detail.receipts.some(
                      (r) => r.opId === o.id && r.source === "grant",
                    )
                      ? m.batch_ai_applied()
                      : states[o.status]()}
                  </Status>
                  {o.conflict && (
                    <Text type="warning" size="sm">
                      {(conflicts[o.conflict] ?? m.batch_conflicts)()}
                    </Text>
                  )}
                </TableCell>
                <TableCell cellLabel={m.batch_certainty()}>
                  {certain(o) ? m.batch_certain() : m.batch_uncertain()}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PageSection>
      {grants.length > 0 && (
        <PageSection title={m.batch_grants()}>
          <Card>
            {grants.map((g) => (
              <div
                key={g.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <Text>
                  {g.datasetName ?? m.batch_whole_model()} ·{" "}
                  {g.split ? splitLabel(g.split) : m.dataset_state_all()} ·{" "}
                  {formatList(g.allowed.map(permissionLabel))}
                </Text>
                <Button
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(
                      () => removeAnnotationGrant({ data: g.id }),
                      m.batch_failed(),
                    )
                  }
                >
                  {m.batch_revoke({ count: formatCount(g.remaining) })}
                </Button>
              </div>
            ))}
          </Card>
        </PageSection>
      )}
    </>
  );
}
