import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import {
  Beaker,
  Download,
  FileArchive,
  Images,
  Network,
  Tags,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import { identifierLabel } from "../../domain/identifiers/schema";
import { MODEL_TABS, type ModelDetail } from "../../domain/models/read-model";
import {
  DEFAULT_TRAINING_PRESET_ID,
  TRAINING_PRESETS,
} from "../../domain/training/recipes";
import { AddSamplesDialog } from "../../features/corpus/AddSamplesDialog";
import { CorpusTable } from "../../features/corpus/CorpusTable";
import { ImportCorpusDialog } from "../../features/corpus/ImportCorpusDialog";
import { ManageTagsDialog } from "../../features/corpus/ManageTagsDialog";
import { bindingLabel } from "../../features/experiments/copy";
import { AiReviewNotice } from "../../features/models/AiReviewNotice";
import { modelCrumbs } from "../../features/models/crumbs";
import { IterationsTable } from "../../features/models/IterationsTable";
import { versionSourceLabel } from "../../features/models/labels";
import { ModelMenu } from "../../features/models/ModelMenu";
import { VersionDialog } from "../../features/models/VersionDialog";
import { TrainButton } from "../../features/training/TrainButton";
import { TrainDialog } from "../../features/training/TrainDialog";
import { getModelDetail, getVersionComparison } from "../../functions/models";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";
import { Button } from "../../ui/kit/Button";
import { Empty } from "../../ui/kit/Empty";
import { Flexbox } from "../../ui/kit/Flex";
import { PageHeaderSkeleton, TableSkeleton } from "../../ui/kit/PageSkeleton";
import { StatisticHero } from "../../ui/kit/Statistic";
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
import { Tabs } from "../../ui/kit/Tabs";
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
  tag: z.uuid().optional().catch(undefined),
  tab: z.enum(MODEL_TABS).optional().catch(undefined),
  version: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_workbench/models/$model")({
  validateSearch: modelSearchSchema,
  loaderDeps: ({ search }) => ({
    version: search.version,
    tab: search.tab ?? "versions",
  }),
  loader: async ({ params, deps }) => {
    const [overview, comparison] = await Promise.all([
      getModelDetail({ data: { model: params.model, tab: deps.tab } }),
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
    samples,
    samplesTotal,
    tags,
    training,
    confirmed,
    validation,
    activeExperimentsCount,
    runs,
    comparison,
    aiReview,
  } = Route.useLoaderData();
  const {
    version: selectedVersion,
    tab = "versions",
    tag: requestedTag,
  } = Route.useSearch();
  const tag = tags.find((t) => t.id === requestedTag)?.id;
  const navigate = Route.useNavigate();
  const [dialog, setDialog] = useState<
    "train" | "upload" | "experiment" | "tags" | "archive" | null
  >(null);
  const close = () => setDialog(null);
  const compared = versions.find(
    ({ version, current }) => version.id === selectedVersion && !current,
  );

  const current = versions.find((v) => v.current)?.version;
  const setTag = (tag: string | undefined) =>
    void navigate({ search: { tab: "samples", tag }, replace: true });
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
      <Tabs
        activeKey={tab}
        items={[
          { key: "versions", label: m.corpus_versions_tab() },
          { key: "samples", label: m.corpus_samples_tab() },
          { key: "experiments", label: m.exp_linked() },
        ]}
        onChange={(tab) => void navigate({ search: { tab, tag } })}
      />
      {tab === "versions" && (
        <>
          <StatisticHero
            title={m.versions_current()}
            value={current ? identifierLabel(current.id) : m.exp_no_version()}
            facts={[
              current ? versionSourceLabel(current.source) : null,
              m.corpus_linked_count({ count: activeExperimentsCount }),
            ]}
            aside={
              <TrainButton
                reviewed={confirmed}
                training={training}
                onClick={() => setDialog("train")}
              />
            }
          />
          <AiReviewNotice model={model} summary={aiReview} />
          <PageSection title={m.corpus_iterations()}>
            <IterationsTable
              runs={runs}
              versions={versions}
              training={training}
            />
          </PageSection>
        </>
      )}
      {tab === "samples" && (
        <>
          <StatisticHero
            title={m.corpus_hero_reviewed()}
            value={formatCount(confirmed)}
            facts={[
              m.corpus_train_count({
                count: samples.filter((s) => s.split === "train").length,
              }),
              m.corpus_validation_count({ count: validation }),
              m.corpus_new_count({ count: training.reviewedSinceLastRun }),
              m.corpus_hero_images({ count: samplesTotal }),
            ]}
          />
          <PageSection
            title={m.corpus_samples()}
            extra={
              <Flexbox horizontal gap={6} wrap="wrap">
                <Button
                  type="primary"
                  icon={Upload}
                  onClick={() => setDialog("upload")}
                >
                  {m.corpus_upload()}
                </Button>
                <Button
                  icon={Beaker}
                  disabled={!experiments.length}
                  onClick={() => setDialog("experiment")}
                >
                  {m.corpus_from_experiment()}
                </Button>
                <Button icon={FileArchive} onClick={() => setDialog("archive")}>
                  {m.corpus_import_heading()}
                </Button>
                <Button
                  icon={Download}
                  render={
                    <a
                      href={`/models/${encodeURIComponent(model.id)}/archive${tag ? `?tag=${encodeURIComponent(tag)}` : ""}`}
                    />
                  }
                >
                  {m.corpus_export()}
                </Button>
                <Button icon={Tags} onClick={() => setDialog("tags")}>
                  {m.corpus_manage_tags()}
                </Button>
              </Flexbox>
            }
          >
            <CorpusTable
              model={model.id}
              tags={tags}
              tag={tag}
              setTag={setTag}
              images={samples}
              hasCurrentVersion={currentVersionId !== null}
              empty={<Empty icon={Images} title={m.corpus_empty_images()} />}
            />
          </PageSection>
        </>
      )}
      {tab === "experiments" && (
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
                      experiment.pinnedVersionId ??
                        (experiment.archivedAt ? null : currentVersionId),
                    )}
                  </TableCell>
                  <TableCell cellLabel={m.status_label()}>
                    <Status
                      tone={experiment.archivedAt ? "neutral" : "success"}
                    >
                      {experiment.archivedAt
                        ? m.exp_archived()
                        : m.exp_active()}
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
      )}
      <VersionDialog
        model={model}
        version={compared?.version ?? null}
        trainingRunId={compared?.training?.runId ?? null}
        comparison={comparison}
        onClose={() =>
          void navigate({
            search: { tab, tag },
            replace: true,
            resetScroll: false,
          })
        }
      />

      {dialog === "tags" && (
        <ManageTagsDialog model={model.id} tags={tags} onClose={close} />
      )}
      {dialog === "archive" && (
        <ImportCorpusDialog model={model.id} open onClose={close} />
      )}
      {(dialog === "upload" || dialog === "experiment") && (
        <AddSamplesDialog
          open
          model={model.id}
          tags={tags}
          experiments={dialog === "experiment" ? experiments : undefined}
          heading={
            dialog === "experiment"
              ? m.corpus_from_experiment()
              : m.corpus_upload()
          }
          onClose={close}
        />
      )}
      <TrainDialog
        set={{
          model: model.id,
          tags,
          training,
          trainingPresets: TRAINING_PRESETS,
          defaultTrainingPresetId: DEFAULT_TRAINING_PRESET_ID,
        }}
        open={dialog === "train"}
        onClose={close}
      />
    </Page>
  );
}
