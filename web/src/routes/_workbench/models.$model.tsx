import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { Beaker, ChartLine, Images, Network, Upload } from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import type { ModelDetail } from "../../domain/models/read-model";
import { DatasetsGrid } from "../../features/datasets/DatasetsGrid";
import { ImportDatasetDialog } from "../../features/datasets/ImportDatasetDialog";
import { bindingLabel } from "../../features/experiments/copy";
import { AiReviewNotice } from "../../features/models/AiReviewNotice";
import { modelCrumbs } from "../../features/models/crumbs";
import { ModelMenu } from "../../features/models/ModelMenu";
import { VersionDialog } from "../../features/models/VersionDialog";
import { VersionsTable } from "../../features/models/VersionsTable";
import { TrainingRunsTable } from "../../features/training/TrainingRunsTable";
import { getModelDetail, getVersionComparison } from "../../functions/models";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";
import { Button } from "../../ui/kit/Button";
import { Empty } from "../../ui/kit/Empty";
import { PageHeaderSkeleton, TableSkeleton } from "../../ui/kit/PageSkeleton";
import { Status } from "../../ui/kit/Status";
import { CardGridSkeleton } from "../../ui/kit/SummaryCard";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { TextLink } from "../../ui/kit/TextLink";
import { formatList } from "../../ui/lists";
import { classLabel, modelName } from "../../ui/model-names";
import { formatCount } from "../../ui/numbers";
import {
  Page,
  PageColumnSkeleton,
  PageSection,
  PageSectionSkeleton,
} from "../../ui/Page";

const modelSearchSchema = z.object({
  version: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_workbench/models/$model")({
  validateSearch: modelSearchSchema,
  loaderDeps: ({ search }) => ({ version: search.version }),
  loader: async ({ params, deps }) => {
    const [overview, comparison] = await Promise.all([
      getModelDetail({ data: { model: params.model } }),
      deps.version
        ? getVersionComparison({
            data: { model: params.model, version: deps.version },
          })
        : null,
    ]);
    if (!overview) throw notFound();
    return { ...overview, comparison };
  },
  staticData: {
    crumbs: ({ loaderData }) => modelCrumbs((loaderData as ModelDetail).model),
  },
  head: ({ loaderData }) => ({
    meta: [{ title: documentTitle(loaderData && modelName(loaderData.model)) }],
  }),
  pendingComponent: () => (
    <PageColumnSkeleton>
      <PageHeaderSkeleton icon meta />
      <PageSectionSkeleton>
        <TableSkeleton rows={2} />
      </PageSectionSkeleton>
      <PageSectionSkeleton>
        <CardGridSkeleton cards={1} />
      </PageSectionSkeleton>
      <PageSectionSkeleton>
        <TableSkeleton rows={2} />
      </PageSectionSkeleton>
    </PageColumnSkeleton>
  ),
  component: ModelPage,
});

function ModelPage() {
  const {
    model,
    records,
    versions,
    experiments,
    currentVersionId,
    datasets,
    runs,
    comparison,
    aiReview,
  } = Route.useLoaderData();
  const { version: selectedVersion } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [importing, setImporting] = useState(false);
  const compared = versions.find(
    ({ version, current }) => version.id === selectedVersion && !current,
  );

  const train = datasets[0] ? (
    <Button
      render={
        <Link
          to="/datasets/$dataset"
          params={{ dataset: datasets[0].dataset.id }}
        />
      }
    >
      {m.model_open_training_dataset()}
    </Button>
  ) : (
    <Button render={<Link to="/experiments" />}>
      {m.dataset_open_experiments()}
    </Button>
  );
  return (
    <Page
      title={modelName(model)}
      icon={Network}
      meta={[model.id, formatList(model.classes.map(classLabel))]}
      actions={
        <ModelMenu
          model={model}
          records={records}
          aiBatches={aiReview.batches}
        />
      }
    >
      <AiReviewNotice model={model} summary={aiReview} />
      <PageSection title={m.exp_linked()}>
        <Table
          aria-label={m.exp_linked()}
          size="small"
          narrow="cards"
          empty={
            experiments.length === 0 ? (
              <Empty icon={Beaker} title={m.exp_none_linked()} />
            ) : undefined
          }
        >
          <TableHeader>
            <tr>
              <TableHead>{m.experiment_column_experiment()}</TableHead>
              <TableHead>{m.exp_version_column()}</TableHead>
              <TableHead className="w-28">{m.status_label()}</TableHead>
              <TableHead className="w-24" numeric>
                {m.units_label()}
              </TableHead>
              <TableHead className="w-24" numeric>
                {m.experiment_column_observations()}
              </TableHead>
            </tr>
          </TableHeader>
          <TableBody>
            {experiments.map((experiment) => (
              <TableRow key={experiment.id} clickable>
                <TableCell cellSlot="title">
                  <TextLink
                    className="block max-w-80 truncate"
                    render={
                      <Link
                        to="/experiments/$experiment"
                        params={{ experiment: experiment.id }}
                      />
                    }
                  >
                    {experiment.name}
                  </TextLink>
                </TableCell>
                <TableCell cellLabel={m.exp_version_column()}>
                  {bindingLabel(
                    experiment.pinnedVersionId,
                    experiment.pinnedVersionId ?? currentVersionId,
                  )}
                </TableCell>
                <TableCell cellLabel={m.status_label()}>
                  <Status tone={experiment.archivedAt ? "neutral" : "success"}>
                    {experiment.archivedAt ? m.exp_archived() : m.exp_active()}
                  </Status>
                </TableCell>
                <TableCell cellLabel={m.units_label()} numeric>
                  {formatCount(experiment.units)}
                </TableCell>
                <TableCell
                  cellLabel={m.experiment_column_observations()}
                  numeric
                >
                  {formatCount(experiment.observations)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PageSection>
      <PageSection title={m.model_versions()}>
        <VersionsTable
          versions={versions}
          empty={
            <Empty
              icon={Network}
              title={m.versions_empty()}
              description={m.versions_empty_description()}
              action={train}
            />
          }
        />
      </PageSection>

      <PageSection
        title={m.model_datasets()}
        extra={
          <Button size="small" icon={Upload} onClick={() => setImporting(true)}>
            {m.dataset_import()}
          </Button>
        }
      >
        <DatasetsGrid
          datasets={datasets}
          empty={
            <Empty
              icon={Images}
              title={m.datasets_empty()}
              description={m.datasets_empty_description()}
              action={
                <Button render={<Link to="/experiments" />}>
                  {m.dataset_open_experiments()}
                </Button>
              }
            />
          }
        />
      </PageSection>

      <PageSection title={m.training_runs()}>
        <TrainingRunsTable
          runs={runs}
          datasetColumn
          empty={
            <Empty
              icon={ChartLine}
              title={m.run_empty_title()}
              description={m.run_empty_description()}
              action={train}
            />
          }
        />
      </PageSection>

      <VersionDialog
        model={model}
        version={compared?.version ?? null}
        trainingRunId={compared?.training?.runId ?? null}
        comparison={comparison}
        onClose={() =>
          void navigate({ search: {}, replace: true, resetScroll: false })
        }
      />

      <ImportDatasetDialog
        open={importing}
        onClose={() => setImporting(false)}
      />
    </Page>
  );
}
