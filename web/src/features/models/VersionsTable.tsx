import { Link } from "@tanstack/react-router";
import { LoaderCircle, Network } from "lucide-react";

import { isReading } from "../../domain/models/comparison";
import type {
  VersionComparison,
  VersionOverview,
} from "../../domain/models/read-model";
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
import { formatError, movement, totalError } from "./comparison";
import { movementTone, versionSourceLabel } from "./labels";

export function VersionsTable({ versions }: { versions: VersionOverview[] }) {
  useRouteRefresh(
    10_000,
    versions.some(
      (item) => item.comparison !== null && isReading(item.comparison),
    ),
  );
  return (
    <Table
      aria-label={m.model_versions()}
      narrow="cards"
      empty={
        versions.length === 0 ? (
          <Empty icon={Network} title={m.versions_empty()} />
        ) : undefined
      }
    >
      <TableHeader>
        <tr>
          <TableHead>{m.version_label()}</TableHead>
          <TableHead>{m.version_source_label()}</TableHead>
          <TableHead>{m.version_column_comparison()}</TableHead>
          <TableHead>{m.version_column_published()}</TableHead>
        </tr>
      </TableHeader>
      <TableBody>
        {versions.map(({ version, current, comparison }) => (
          <TableRow key={version.id}>
            <TableCell cellSlot="title">
              <Flexbox horizontal align="center" gap={8}>
                <IdentifierName id={version.id} />
                <VersionStatus current={current} comparison={comparison} />
              </Flexbox>
            </TableCell>
            <TableCell cellLabel={m.version_source_label()}>
              {version.source.kind === "training_run" ? (
                <TextLink
                  render={
                    <Link
                      to="/models/$model/runs/$runId"
                      params={{
                        model: version.modelId,
                        runId: version.source.trainingRunId,
                      }}
                    />
                  }
                >
                  {versionSourceLabel(version.source)}
                </TextLink>
              ) : (
                versionSourceLabel(version.source)
              )}
            </TableCell>
            <TableCell cellLabel={m.version_column_comparison()}>
              <Flexbox horizontal align="center" gap={8}>
                <CountError comparison={comparison} />
                {!current && version.artifact && (
                  <TextLink
                    render={
                      <Link
                        to="/models/$model"
                        params={{ model: version.modelId }}
                        search={{ tab: "versions", version: version.id }}
                      />
                    }
                  >
                    {m.versions_compare()}
                  </TextLink>
                )}
              </Flexbox>
            </TableCell>
            <TableCell cellLabel={m.version_column_published()}>
              <Timestamp value={version.createdAt} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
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
