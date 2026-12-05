import { createFileRoute } from "@tanstack/react-router";
import { Beaker, Plus } from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import { ExperimentsTable } from "../../features/experiments/ExperimentsTable";
import { NewExperimentDialog } from "../../features/experiments/NewExperimentDialog";
import { getExperiments } from "../../functions/experiments";
import { getModelOptions } from "../../functions/models";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";
import { Button } from "../../ui/kit/Button";
import { Empty } from "../../ui/kit/Empty";
import { PageHeaderSkeleton, TableSkeleton } from "../../ui/kit/PageSkeleton";
import { Tabs } from "../../ui/kit/Tabs";
import { formatCount } from "../../ui/numbers";
import { Page, PageColumnSkeleton } from "../../ui/Page";

export const Route = createFileRoute("/_workbench/experiments/")({
  validateSearch: z.object({
    tab: z.enum(["active", "archived"]).optional().catch(undefined),
  }),
  loader: () => Promise.all([getExperiments(), getModelOptions()]),
  staticData: { crumbs: () => [{ label: m.experiments_label() }] },
  head: () => ({
    meta: [{ title: documentTitle(m.experiments_label()) }],
  }),
  pendingComponent: () => (
    <PageColumnSkeleton>
      <PageHeaderSkeleton description />
      <TableSkeleton />
    </PageColumnSkeleton>
  ),
  component: ExperimentsPage,
});

function ExperimentsPage() {
  const [experiments, models] = Route.useLoaderData();
  const { tab = "active" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [creating, setCreating] = useState(false);
  const activeExperiments = experiments.filter((e) => !e.experiment.archivedAt);
  const archivedExperiments = experiments.filter(
    (e) => !!e.experiment.archivedAt,
  );
  const shownTab = archivedExperiments.length > 0 ? tab : "active";
  const create = (
    <Button type="primary" icon={Plus} onClick={() => setCreating(true)}>
      {m.experiment_new()}
    </Button>
  );

  return (
    <Page
      title={m.experiments_label()}
      description={m.experiments_description()}
      actions={experiments.length > 0 ? create : undefined}
    >
      {archivedExperiments.length > 0 ? (
        <Tabs
          activeKey={shownTab}
          onChange={(tab) =>
            void navigate({
              search: { tab: tab === "archived" ? tab : undefined },
            })
          }
          items={[
            {
              key: "active",
              label: m.exp_tab_count({
                label: m.exp_active(),
                count: formatCount(activeExperiments.length),
              }),
            },
            {
              key: "archived",
              label: m.exp_tab_count({
                label: m.exp_archived(),
                count: formatCount(archivedExperiments.length),
              }),
            },
          ]}
        />
      ) : null}
      <ExperimentsTable
        key={shownTab}
        experiments={
          shownTab === "archived" ? archivedExperiments : activeExperiments
        }
        empty={
          <Empty
            icon={Beaker}
            title={
              shownTab === "active"
                ? m.experiments_empty()
                : m.exp_archived_empty()
            }
            description={
              shownTab === "active"
                ? m.experiments_empty_description()
                : undefined
            }
            action={shownTab === "active" ? create : undefined}
          />
        }
      />
      <NewExperimentDialog
        models={models}
        open={creating}
        onClose={() => setCreating(false)}
      />
    </Page>
  );
}
