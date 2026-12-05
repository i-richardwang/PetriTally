import { createFileRoute, Link } from "@tanstack/react-router";
import { CheckCheck, ListChecks, Play } from "lucide-react";
import { z } from "zod";

import { BatchList } from "../../features/annotation/BatchList";
import {
  sampleStateLabel,
  sampleStateTone,
  splitLabel,
} from "../../features/corpus/labels";
import { modelCrumbs } from "../../features/models/crumbs";
import {
  acceptClearSuggestions,
  getChangesetList,
} from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { documentTitle } from "../../ui/documentTitle";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { Button } from "../../ui/kit/Button";
import { Empty } from "../../ui/kit/Empty";
import { Flexbox } from "../../ui/kit/Flex";
import { PageHeaderSkeleton, TableSkeleton } from "../../ui/kit/PageSkeleton";
import { Status } from "../../ui/kit/Status";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { Tabs } from "../../ui/kit/Tabs";
import { Tag } from "../../ui/kit/Tag";
import { TextLink } from "../../ui/kit/TextLink";
import { Page, PageColumnSkeleton } from "../../ui/Page";

type Loaded = Awaited<ReturnType<typeof getChangesetList>>;

export const Route = createFileRoute("/_workbench/models/$model_/changesets/")({
  validateSearch: z.object({
    tab: z.enum(["images", "tasks"]).optional().catch(undefined),
  }),
  loader: ({ params }) => getChangesetList({ data: { modelId: params.model } }),
  staticData: {
    crumbs: ({ loaderData }) => [
      ...modelCrumbs((loaderData as Loaded).model),
      { label: m.ai_suggestions_label() },
    ],
  },
  head: () => ({ meta: [{ title: documentTitle(m.ai_suggestions_label()) }] }),
  pendingComponent: () => (
    <PageColumnSkeleton>
      <PageHeaderSkeleton icon />
      <TableSkeleton rows={4} />
    </PageColumnSkeleton>
  ),
  component: BatchesPage,
});

function BatchesPage() {
  const { model, batches, images } = Route.useLoaderData();
  const { tab = "images" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const confirm = useConfirmDestructive();
  const first = images[0];
  useRouteRefresh(10_000);
  const empty = (
    <Empty
      icon={ListChecks}
      title={m.batch_empty()}
      description={m.ai_empty_description()}
    />
  );
  const acceptClear = () =>
    confirm({
      title: m.ai_accept_clear(),
      content: images.some((image) => image.validation)
        ? m.ai_validation_warning()
        : m.ai_accept_clear_description(),
      confirmLabel: m.ai_accept_clear(),
      failure: m.ai_decision_failed(),
      onConfirm: async () => {
        await acceptClearSuggestions({ data: { modelId: model.id } });
      },
    });
  return (
    <Page
      title={m.ai_suggestions_label()}
      icon={ListChecks}
      actions={
        tab === "images" && first ? (
          <>
            <Button icon={CheckCheck} onClick={acceptClear}>
              {m.ai_accept_clear()}
            </Button>
            <Button
              type="primary"
              icon={Play}
              render={
                <Link
                  to="/models/$model/images/$digest"
                  params={{ model: model.id, digest: first.digest }}
                  search={{ queue: "pending" }}
                />
              }
            >
              {m.ai_continuous_count({ count: images.length })}
            </Button>
          </>
        ) : undefined
      }
    >
      <Tabs
        activeKey={tab}
        items={[
          {
            key: "images",
            label: images.length
              ? m.ai_pending_images_tab_count({ count: images.length })
              : m.ai_pending_images_tab(),
          },
          {
            key: "tasks",
            label: batches.length
              ? m.ai_tasks_tab_count({ count: batches.length })
              : m.ai_tasks_tab(),
          },
        ]}
        onChange={(value) => void navigate({ search: { tab: value } })}
      />
      {tab === "tasks" ? (
        <BatchList modelId={model.id} batches={batches} empty={empty} />
      ) : (
        <Table
          aria-label={m.ai_pending_images_tab()}
          narrow="cards"
          empty={first ? undefined : empty}
        >
          <TableHeader>
            <tr>
              <TableHead>{m.image_label()}</TableHead>
              <TableHead>{m.status_label()}</TableHead>
              <TableHead>{m.ai_suggestions_label()}</TableHead>
            </tr>
          </TableHeader>
          <TableBody>
            {images.map((image) => (
              <TableRow key={image.digest} clickable>
                <TableCell cellSlot="title">
                  <TextLink
                    render={
                      <Link
                        to="/models/$model/images/$digest"
                        params={{ model: model.id, digest: image.digest }}
                        search={{ queue: "pending" }}
                      />
                    }
                  >
                    {image.filename}
                  </TextLink>
                </TableCell>
                <TableCell cellLabel={m.status_label()}>
                  <Flexbox horizontal align="center" gap={6} wrap="wrap">
                    <Status tone={sampleStateTone(image.state)}>
                      {sampleStateLabel(image.state)}
                    </Status>
                    {image.validation ? (
                      <Tag size="small" color="warning">
                        {splitLabel("val")}
                      </Tag>
                    ) : null}
                  </Flexbox>
                </TableCell>
                <TableCell cellLabel={m.ai_suggestions_label()}>
                  {image.pendingAiCount === 0
                    ? m.batch_progress_scan()
                    : image.needsCheck > 0
                      ? m.batch_progress_open({
                          checks: image.needsCheck,
                          certain: image.pendingAiCount - image.needsCheck,
                        })
                      : m.ai_pending_summary_clear({
                          count: image.pendingAiCount,
                        })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Page>
  );
}
