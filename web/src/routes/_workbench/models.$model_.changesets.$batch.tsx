import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ListChecks, RotateCcw } from "lucide-react";

import {
  type BatchView,
  batchTitle,
} from "../../features/annotation/review-queue";
import { modelCrumbs } from "../../features/models/crumbs";
import { getChangeset, revertChangeset } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { documentTitle } from "../../ui/documentTitle";
import { Button } from "../../ui/kit/Button";
import { PageHeaderSkeleton, TableSkeleton } from "../../ui/kit/PageSkeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { TextLink } from "../../ui/kit/TextLink";
import { toast } from "../../ui/kit/Toast";
import { Page, PageColumnSkeleton } from "../../ui/Page";

export const Route = createFileRoute(
  "/_workbench/models/$model_/changesets/$batch",
)({
  loader: async ({ params }) => {
    const view = await getChangeset({
      data: { modelId: params.model, id: params.batch },
    });
    if (!view) throw notFound();
    return view;
  },
  staticData: {
    crumbs: ({ loaderData }) => {
      const view = loaderData as BatchView;
      return [
        ...modelCrumbs(view.model),
        {
          label: m.ai_suggestions_label(),
          href: `/models/${view.model.id}/changesets?tab=tasks`,
        },
        { label: batchTitle(view.summary) },
      ];
    },
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: documentTitle(loaderData && batchTitle(loaderData.summary)) },
    ],
  }),
  pendingComponent: () => (
    <PageColumnSkeleton>
      <PageHeaderSkeleton icon />
      <TableSkeleton rows={4} />
    </PageColumnSkeleton>
  ),
  component: BatchPage,
});

function BatchPage() {
  const { model, summary, detail } = Route.useLoaderData();
  const confirm = useConfirmDestructive();
  const counts = new Map<string, number>();
  const appliedImages = new Set<string>();
  for (const row of detail.ops) {
    if (row.status === "pending")
      counts.set(row.imageId, (counts.get(row.imageId) ?? 0) + 1);
    if (row.status === "applied" && row.conflict !== "later-edit")
      appliedImages.add(row.imageId);
  }
  const canRevert = detail.images.some((row) =>
    row.fullScan
      ? row.scanStatus === "confirmed" &&
        row.confirmedRevisionId !== null &&
        row.confirmedRevisionId === row.revisionId
      : appliedImages.has(row.imageId),
  );
  const revert = () =>
    confirm({
      title: m.ai_revert_task(),
      content: m.ai_revert_task_description(),
      confirmLabel: m.ai_revert_task(),
      failure: m.ai_decision_failed(),
      onConfirm: async () => {
        const outcome = await revertChangeset({
          data: { id: summary.id },
        });
        if (
          outcome.revertedImages > 0 &&
          (outcome.skippedImages > 0 || outcome.skippedOps > 0)
        ) {
          toast.success(
            m.ai_revert_partial({
              reverted: outcome.revertedImages,
              skippedImages: outcome.skippedImages,
              skippedOps: outcome.skippedOps,
            }),
          );
        } else if (outcome.revertedImages > 0) {
          toast.success(m.ai_revert_done({ reverted: outcome.revertedImages }));
        } else {
          toast.error(m.ai_revert_skipped_all());
        }
      },
    });
  return (
    <Page
      title={batchTitle(summary)}
      icon={ListChecks}
      actions={
        canRevert ? (
          <Button icon={RotateCcw} onClick={revert}>
            {m.ai_revert_task()}
          </Button>
        ) : undefined
      }
    >
      <Table aria-label={m.dataset_images()} narrow="cards">
        <TableHeader>
          <tr>
            <TableHead>{m.image_label()}</TableHead>
            <TableHead numeric>{m.ai_suggestions_label()}</TableHead>
          </tr>
        </TableHeader>
        <TableBody>
          {detail.images.map(({ imageId, filename, scanStatus }) => {
            const pendingCount = counts.get(imageId) ?? 0;
            return (
              <TableRow key={imageId} clickable>
                <TableCell cellSlot="title">
                  <TextLink
                    render={
                      <Link
                        to="/models/$model/images/$digest"
                        params={{ model: model.id, digest: imageId }}
                        search={{ fromBatch: summary.id }}
                      />
                    }
                  >
                    {filename}
                  </TextLink>
                </TableCell>
                <TableCell numeric>
                  {pendingCount === 0 && scanStatus === "pending"
                    ? m.batch_progress_scan()
                    : pendingCount}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Page>
  );
}
