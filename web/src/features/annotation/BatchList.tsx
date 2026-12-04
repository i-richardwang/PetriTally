import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import {
  type BatchState,
  batchState,
  sortBatches,
} from "../../domain/annotation/changesets";
import { m } from "../../paraglide/messages";
import { Flexbox } from "../../ui/kit/Flex";
import { Status, type StatusTone } from "../../ui/kit/Status";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { Tag } from "../../ui/kit/Tag";
import { Text } from "../../ui/kit/Text";
import { TextLink } from "../../ui/kit/TextLink";
import { formatCount } from "../../ui/numbers";
import { Timestamp } from "../../ui/Timestamp";
import { type BatchSummary, batchKindLabel, batchTitle } from "./review-queue";

const STATES = {
  pending: { tone: "warning", label: m.batch_state_pending },
  partial: { tone: "info", label: m.batch_state_partial },
  done: { tone: "success", label: m.batch_state_done },
} as const satisfies Record<
  BatchState,
  { tone: StatusTone; label: () => string }
>;

export function BatchList({
  modelId,
  batches,
  empty,
}: {
  modelId: string;
  batches: readonly BatchSummary[];
  empty: ReactNode;
}) {
  return (
    <Table
      aria-label={m.ai_suggestions_label()}
      narrow="cards"
      empty={batches.length === 0 ? empty : undefined}
    >
      <TableHeader>
        <tr>
          <TableHead>{m.batch_column_batch()}</TableHead>
          <TableHead>{m.batch_column_progress()}</TableHead>
          <TableHead numeric>{m.dataset_images()}</TableHead>
          <TableHead>{m.batch_column_created()}</TableHead>
          <TableHead>{m.status_label()}</TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        {sortBatches(batches).map((batch) => {
          const state = STATES[batchState(batch)];
          return (
            <TableRow key={batch.id} clickable>
              <TableCell cellSlot="title">
                <Flexbox horizontal align="center" gap={8} wrap="wrap">
                  <TextLink
                    className="block max-w-80 truncate"
                    render={
                      <Link
                        to="/models/$model/changesets/$batch"
                        params={{ model: modelId, batch: batch.id }}
                      />
                    }
                  >
                    {batchTitle(batch)}
                  </TextLink>
                  <Tag size="small">{batchKindLabel(batch)}</Tag>
                </Flexbox>
              </TableCell>
              <TableCell cellLabel={m.batch_column_progress()}>
                <Progress batch={batch} />
              </TableCell>
              <TableCell cellLabel={m.dataset_images()} numeric>
                <Flexbox horizontal align="center" gap={8} justify="flex-end">
                  {batch.valImages > 0 ? (
                    <Tag size="small" color="warning">
                      {m.batch_validation_images({ count: batch.valImages })}
                    </Tag>
                  ) : null}
                  {formatCount(batch.images)}
                </Flexbox>
              </TableCell>
              <TableCell cellLabel={m.batch_column_created()}>
                <Timestamp value={batch.createdAt} />
              </TableCell>
              <TableCell cellLabel={m.status_label()}>
                <Status tone={state.tone}>{state.label()}</Status>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function Progress({ batch }: { batch: BatchSummary }) {
  if (batch.pending > 0) {
    return (
      <Text>
        {m.batch_progress_open({
          checks: batch.pendingCheck,
          certain: batch.pending - batch.pendingCheck,
        })}
      </Text>
    );
  }
  if (batch.unconfirmedScans > 0) return <Text>{m.batch_progress_scan()}</Text>;
  return (
    <Text type="secondary">
      {m.batch_progress_done({
        count: batch.applied + batch.rejected + batch.reverted,
      })}
    </Text>
  );
}
