import { createFileRoute } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";

import { initialScanQueue } from "../../domain/annotation/changesets";
import {
  BatchList,
  ReviewInitialScans,
} from "../../features/annotation/BatchList";
import { modelCrumbs } from "../../features/models/crumbs";
import { getChangesetList } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { Empty } from "../../ui/kit/Empty";
import { PageHeaderSkeleton, TableSkeleton } from "../../ui/kit/PageSkeleton";
import { modelName } from "../../ui/model-names";
import { Page, PageColumnSkeleton } from "../../ui/Page";

type Loaded = Awaited<ReturnType<typeof getChangesetList>>;

export const Route = createFileRoute("/_workbench/models/$model_/changesets/")({
  loader: ({ params }) => getChangesetList({ data: { modelId: params.model } }),
  staticData: {
    crumbs: ({ loaderData }) => [
      ...modelCrumbs((loaderData as Loaded).model),
      { label: m.batch_review() },
    ],
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: documentTitle(
          loaderData &&
            m.batch_review_title({ batch: modelName(loaderData.model) }),
        ),
      },
    ],
  }),
  pendingComponent: () => (
    <PageColumnSkeleton>
      <PageHeaderSkeleton icon description />
      <TableSkeleton rows={4} />
    </PageColumnSkeleton>
  ),
  component: BatchesPage,
});

/**
 * The batches, led, while initial scans wait, by a way to review them one
 * after another on the image workbench, starting from the first waiting.
 */
function BatchesPage() {
  const { model, batches } = Route.useLoaderData();
  useRouteRefresh(10_000);
  const scans = initialScanQueue(batches);
  return (
    <Page
      title={m.batch_review()}
      icon={ListChecks}
      description={m.batch_review_description()}
      actions={
        scans.length > 0 ? (
          <ReviewInitialScans modelId={model.id} scans={scans} />
        ) : undefined
      }
    >
      <BatchList
        modelId={model.id}
        batches={batches}
        empty={
          <Empty
            icon={ListChecks}
            title={m.batch_empty()}
            description={m.batch_empty_description()}
          />
        }
      />
    </Page>
  );
}
