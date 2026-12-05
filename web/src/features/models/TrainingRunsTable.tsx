import { Link } from "@tanstack/react-router";
import { Network } from "lucide-react";

import type { TrainingReadiness } from "../../domain/corpus/read-model";
import type { VersionOverview } from "../../domain/models/read-model";
import type { TrainingRunOverview } from "../../domain/training/read-model";
import type { TrainingRun } from "../../domain/training/schema";
import { m } from "../../paraglide/messages";
import { Absent } from "../../ui/Absent";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { IdentifierName } from "../../ui/IdentifierName";
import { Empty } from "../../ui/kit/Empty";
import { Flexbox } from "../../ui/kit/Flex";
import { Status } from "../../ui/kit/Status";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { TextLink } from "../../ui/kit/TextLink";
import { ResumeTrainingDialog } from "../training/ResumeTrainingDialog";
import { useTrainingRunControl } from "../training/run-control";
import { TrainingRunMenu } from "../training/TrainingRunMenu";

export function TrainingRunsTable({
  runs,
  versions,
  training,
}: {
  runs: TrainingRunOverview[];
  versions: VersionOverview[];
  training: TrainingReadiness;
}) {
  useRouteRefresh(10_000, training.active !== null);
  const outputs = new Map<string, string[]>();
  for (const { trainingRunId, version } of versions) {
    if (!trainingRunId) continue;
    const ids = outputs.get(trainingRunId) ?? [];
    ids.push(version.id);
    outputs.set(trainingRunId, ids);
  }
  return (
    <Table
      aria-label={m.training_runs_title()}
      narrow="cards"
      empty={
        runs.length === 0 ? (
          <Empty icon={Network} title={m.training_runs_empty()} />
        ) : undefined
      }
    >
      <TableHeader>
        <tr>
          <TableHead>{m.run_column_run()}</TableHead>
          <TableHead>{m.training_run_kind()}</TableHead>
          <TableHead>{m.status_label()}</TableHead>
          <TableHead>{m.corpus_training_scope()}</TableHead>
          <TableHead numeric>{m.parameter_epochs()}</TableHead>
          <TableHead>{m.training_outputs()}</TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        {runs.map((entry) => (
          <TableRow key={entry.run.id}>
            <TableCell cellSlot="title">
              <IdentifierName
                id={entry.run.id}
                render={
                  <TextLink
                    render={
                      <Link
                        to="/models/$model/runs/$runId"
                        params={{
                          model: entry.run.modelId,
                          runId: entry.run.id,
                        }}
                      />
                    }
                  />
                }
              />
            </TableCell>
            <TableCell cellLabel={m.training_run_kind()}>
              {entry.kind === "managed"
                ? m.training_managed()
                : m.training_offline()}
            </TableCell>
            <TableCell cellLabel={m.status_label()}>
              {entry.kind === "managed" ? (
                <RunControl run={entry.run} training={training} />
              ) : (
                <Status tone="success">{m.batch_state_done()}</Status>
              )}
            </TableCell>
            <TableCell cellLabel={m.corpus_training_scope()}>
              {entry.kind === "managed"
                ? entry.scopeLabel || m.corpus_all()
                : entry.run.externalCorpus.description}
            </TableCell>
            <TableCell cellLabel={m.parameter_epochs()} numeric>
              {m.progress_count({
                completed: entry.completed,
                total: entry.run.recipe.parameters.epochs,
              })}
            </TableCell>
            <TableCell cellLabel={m.training_outputs()}>
              <Flexbox gap={4}>
                {outputs
                  .get(entry.run.id)
                  ?.map((id) => <IdentifierName key={id} id={id} />) ?? (
                  <Absent />
                )}
              </Flexbox>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
function RunControl({
  run,
  training,
}: {
  run: TrainingRun;
  training: TrainingReadiness;
}) {
  const blockedByRunId =
    training.active && training.active.id !== run.id
      ? training.active.id
      : null;
  const control = useTrainingRunControl({ run, blockedByRunId });
  return (
    <>
      <TrainingRunMenu run={run} control={control} blocked={!!blockedByRunId} />
      {control.resuming && (
        <ResumeTrainingDialog
          detail={{ run, workers: training.workers }}
          open
          onClose={control.closeResume}
        />
      )}
    </>
  );
}
