import { Link } from "@tanstack/react-router";
import { LoaderCircle, Network } from "lucide-react";

import type { TrainingReadiness } from "../../domain/corpus/read-model";
import { isReading } from "../../domain/models/comparison";
import type {
  VersionComparison,
  VersionOverview,
} from "../../domain/models/read-model";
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
import { Text } from "../../ui/kit/Text";
import { TextLink } from "../../ui/kit/TextLink";
import { Timestamp } from "../../ui/Timestamp";
import { ResumeTrainingDialog } from "../training/ResumeTrainingDialog";
import { useTrainingRunControl } from "../training/run-control";
import { TrainingRunMenu } from "../training/TrainingRunMenu";
import { formatError, movement, totalError } from "./comparison";
import { movementTone, versionSourceLabel } from "./labels";

export function IterationsTable({
  versions,
  runs,
  training,
}: {
  versions: VersionOverview[];
  runs: TrainingRunOverview[];
  training: TrainingReadiness;
}) {
  useRouteRefresh(
    10_000,
    training.active !== null ||
      versions.some((v) => v.comparison !== null && isReading(v.comparison)),
  );
  const rows: {
    run: TrainingRunOverview | null;
    version: VersionOverview | null;
    at: string;
  }[] = [];
  const matched = new Set<string>();
  for (const run of runs) {
    const outputs = versions.filter((v) => v.training?.runId === run.run.id);
    for (const version of outputs) {
      rows.push({ run, version, at: version.version.createdAt });
      matched.add(version.version.id);
    }
    if (!outputs.length)
      rows.push({ run, version: null, at: run.run.createdAt });
  }
  for (const version of versions)
    if (!matched.has(version.version.id))
      rows.push({ version, run: null, at: version.version.createdAt });
  rows.sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Table
      aria-label={m.corpus_iterations()}
      narrow="cards"
      empty={
        !rows.length ? (
          <Empty icon={Network} title={m.versions_empty()} />
        ) : undefined
      }
    >
      <TableHeader>
        <tr>
          <TableHead>{m.run_column_run()}</TableHead>
          <TableHead>{m.version_label()}</TableHead>
          <TableHead>{m.status_label()}</TableHead>
          <TableHead>{m.corpus_training_scope()}</TableHead>
          <TableHead>{m.version_column_comparison()}</TableHead>
          <TableHead numeric>{m.parameter_epochs()}</TableHead>
          <TableHead>{m.version_column_published()}</TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        {rows.map(({ run, version, at }) => (
          <TableRow key={version?.version.id ?? run!.run.id}>
            <TableCell cellSlot="title">
              {run ? (
                <IdentifierName
                  id={run.run.id}
                  render={
                    <TextLink
                      render={
                        <Link
                          to="/models/$model/runs/$runId"
                          params={{ model: run.run.modelId, runId: run.run.id }}
                        />
                      }
                    />
                  }
                />
              ) : version ? (
                versionSourceLabel(version.version.source)
              ) : (
                <Absent />
              )}
            </TableCell>
            <TableCell cellLabel={m.version_label()}>
              {version ? (
                <Flexbox horizontal align="center" gap={8} wrap="wrap">
                  <IdentifierName id={version.version.id} />
                  <VersionStatus
                    current={version.current}
                    comparison={version.comparison}
                  />
                  {!version.current && (
                    <TextLink
                      render={
                        <Link
                          to="/models/$model"
                          params={{ model: version.version.modelId }}
                          search={{ version: version.version.id }}
                        />
                      }
                    >
                      {m.versions_compare()}
                    </TextLink>
                  )}
                </Flexbox>
              ) : (
                <Absent />
              )}
            </TableCell>
            <TableCell cellLabel={m.status_label()}>
              {run?.kind === "managed" ? (
                <IterationControl run={run.run} training={training} />
              ) : run ? (
                m.training_offline()
              ) : (
                <Absent />
              )}
            </TableCell>
            <TableCell cellLabel={m.corpus_training_scope()}>
              {run ? (
                run.scopeLabel ||
                (run.kind === "offline"
                  ? run.run.externalDataset.description
                  : m.corpus_all())
              ) : (
                <Absent />
              )}
            </TableCell>
            <TableCell cellLabel={m.version_column_comparison()}>
              {version && !version.current ? (
                <CountError comparison={version.comparison} />
              ) : (
                <Absent />
              )}
            </TableCell>
            <TableCell cellLabel={m.parameter_epochs()} numeric>
              {run ? (
                m.progress_count({
                  completed: run.completed,
                  total: run.run.recipe.parameters.epochs,
                })
              ) : (
                <Absent />
              )}
            </TableCell>
            <TableCell cellLabel={m.version_column_published()}>
              <Timestamp value={at} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
function IterationControl({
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
function VersionStatus({
  current,
  comparison,
}: {
  current: boolean;
  comparison: VersionComparison | null;
}) {
  if (current) return <Status tone="success">{m.versions_current()}</Status>;
  if (!comparison || !isReading(comparison)) return null;
  return (
    <Status tone="info" icon={LoaderCircle} spin>
      {m.versions_comparing({
        read: comparison.candidate.read,
        total: comparison.heldOut,
      })}
    </Status>
  );
}

function CountError({ comparison }: { comparison: VersionComparison | null }) {
  const accuracy = comparison?.accuracy;
  if (!comparison || !accuracy) return <Absent />;
  const candidate = totalError(accuracy.candidate);
  const current = accuracy.current ? totalError(accuracy.current) : null;
  const moved = current === null ? "none" : movement(current, candidate);
  return (
    <Flexbox horizontal align="baseline" gap={8}>
      <Text as="span" type={movementTone(moved)}>
        {current === null
          ? formatError(candidate)
          : m.versions_comparison_error({
              current: formatError(current),
              candidate: formatError(candidate),
            })}
      </Text>
      <Text as="span" type="tertiary">
        {m.versions_image_count({
          count: comparison.scored,
        })}
      </Text>
    </Flexbox>
  );
}
