import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";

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
  selectedTask,
  detail,
  empty,
}: {
  modelId: string;
  batches: readonly BatchSummary[];
  selectedTask?: string;
  detail: ReactNode;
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
          <TableHead numeric>{m.corpus_images()}</TableHead>
          <TableHead>{m.batch_column_created()}</TableHead>
          <TableHead>{m.status_label()}</TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        {sortBatches(batches).map((batch) => {
          const state = STATES[batchState(batch)];
          return (
            <Fragment key={batch.id}>
              <TableRow clickable>
                <TableCell cellSlot="title">
                  <Flexbox horizontal align="center" gap={8} wrap="wrap">
                    <TextLink
                      className="block max-w-80 truncate"
                      render={
                        <Link
                          to="/models/$model"
                          params={{ model: modelId }}
                          aria-expanded={selectedTask === batch.id}
                          search={{
                            tab: "review",
                            task:
                              selectedTask === batch.id ? undefined : batch.id,
                          }}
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
                <TableCell cellLabel={m.corpus_images()} numeric>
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
              {selectedTask === batch.id && (
                <TableRow>
                  <TableCell colSpan={5}>{detail}</TableCell>
                </TableRow>
              )}
            </Fragment>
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
