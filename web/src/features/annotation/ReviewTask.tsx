import { Link } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";

import { revertChangeset } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { Button } from "../../ui/kit/Button";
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
import { PageSection } from "../../ui/Page";
import { type ReviewTaskView, reviewTaskTitle } from "./review-queue";

export function ReviewTask({
  modelId,
  summary,
  detail,
}: ReviewTaskView & { modelId: string }) {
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
    <PageSection
      title={reviewTaskTitle(summary)}
      extra={
        canRevert ? (
          <Button icon={RotateCcw} onClick={revert}>
            {m.ai_revert_task()}
          </Button>
        ) : undefined
      }
    >
      <Table aria-label={m.corpus_images()} narrow="cards">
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
                        params={{ model: modelId, digest: imageId }}
                        search={{ task: summary.id }}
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
    </PageSection>
  );
}
