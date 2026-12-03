import { Link } from "@tanstack/react-router";
import { ListTree } from "lucide-react";
import { useState } from "react";

import type { ReviewSource } from "../../domain/annotation/schema";
import { m } from "../../paraglide/messages";
import { PageMenu } from "../../ui/ActionsMenu";
import { Button } from "../../ui/kit/Button";
import { Form } from "../../ui/kit/Form";
import { Switch } from "../../ui/kit/Switch";
import { Stepper } from "../../ui/Stepper";
import {
  Workbench,
  WorkbenchEmpty,
  WorkbenchFooter,
} from "../../ui/shell/Workbench";
import { useBatchCommands } from "./batch-commands";
import { ImageWorkbench } from "./ImageWorkbench";
import { useWorkbenchKeys } from "./keys";
import { type BatchView, batchImages } from "./review-queue";
import { TrialDialog } from "./TrialDialog";

/**
 * An initial scan reviewed image by image on the image workbench: the whole
 * dish with every box the AI drew and the places it asks to check, editable
 * once unlocked. Confirming the image (Enter) stores its boxes as the review,
 * settles what the scan proposed for it, and moves on to the next image still
 * waiting: in this batch, or else in the model's next initial scan still
 * waiting, so scans that arrive one image per batch are reviewed in one go.
 * Once nothing is left waiting, the top bar leads back to the batches. The
 * footer steps through the batch's images, or, for a one-image batch, through
 * the waiting initial scans, either kept to those with something to check;
 * it also leads to the batch's changes one by one; the menu confirms at once
 * the images with nothing to check.
 */
export function SweepReview({
  view,
  title,
  onlyChecks,
  onOnlyChecksChange,
  stepTo,
  stepToBatch,
  stepping,
  onChanges,
}: {
  view: BatchView;
  title: string;
  onlyChecks: boolean;
  onOnlyChecksChange: (onlyChecks: boolean) => void;
  /** Shows another image of the batch. */
  stepTo: (imageId: string) => unknown;
  /** Shows another initial scan, on its first image still waiting. */
  stepToBatch: (batchId: string) => unknown;
  /** Another image is on its way. */
  stepping: boolean;
  onChanges: () => void;
}) {
  const { detail, model, image } = view;
  const commands = useBatchCommands(detail);
  const [trial, setTrial] = useState(false);
  const current = image?.review.ref.digest ?? null;
  const all = batchImages(detail);
  const listed = all.filter(
    (item) => !onlyChecks || item.checks > 0 || item.imageId === current,
  );
  const at = listed.findIndex((item) => item.imageId === current);
  const following = [...listed.slice(at + 1), ...listed.slice(0, at)].find(
    (item) => item.waiting && item.imageId !== current,
  );
  const ownId = detail.batch.id;
  const scans = view.initialQueue ?? [];
  const queue = scans.filter(
    (scan) => !onlyChecks || scan.checks > 0 || scan.id === ownId,
  );
  const queueAt = queue.findIndex((scan) => scan.id === ownId);
  const nextScan =
    queueAt === -1
      ? undefined
      : [...queue.slice(queueAt + 1), ...queue.slice(0, queueAt)][0];
  // A one-image batch steps through the waiting initial scans instead.
  const acrossScans = all.length === 1 && queueAt !== -1 && queue.length > 1;
  const neighbor = (offset: number) => {
    if (acrossScans) {
      const scan = queue[queueAt + offset];
      return scan ? () => stepToBatch(scan.id) : undefined;
    }
    const target = listed[at + offset];
    return target ? () => stepTo(target.imageId) : undefined;
  };
  const toPrevious = neighbor(-1),
    toNext = neighbor(1);
  const position = acrossScans
    ? { index: queueAt + 1, total: queue.length }
    : { index: at + 1, total: listed.length };
  const advance = following
    ? () => stepTo(following.imageId)
    : nextScan
      ? () => stepToBatch(nextScan.id)
      : undefined;
  const finished =
    !all.some((item) => item.waiting) &&
    !scans.some((scan) => scan.id !== ownId);
  useWorkbenchKeys({ ArrowLeft: toPrevious, ArrowRight: toNext });

  // The AI's proposal is on view while the image has changes pending, until
  // the reader picks another reading of this image.
  const proposed =
    !!image?.review.proposal &&
    !!all.find((item) => item.imageId === current)?.pending;
  const [picked, setPicked] = useState<{
    digest: string | null;
    show: ReviewSource | undefined;
  } | null>(null);
  const show =
    picked?.digest === current
      ? picked.show
      : proposed
        ? ("proposal" as const)
        : undefined;

  const menu = (
    <PageMenu
      label={m.item_actions({ name: title })}
      items={commands.menu({
        withClean: true,
        onTrial: () => setTrial(true),
        extra: [
          {
            key: "changes",
            icon: ListTree,
            label: m.batch_view_changes(),
            onClick: onChanges,
          },
        ],
      })}
    />
  );
  const steps = (
    <WorkbenchFooter label={m.batch_images()}>
      <Stepper
        previous={{ label: m.image_previous(), onClick: toPrevious }}
        next={{ label: m.image_next(), onClick: toNext }}
      >
        {m.ui_step_position(position)}
      </Stepper>
      <Form.Field
        label={m.batch_only_checks()}
        layout="horizontal"
        className="flex-none"
      >
        <Switch
          size="small"
          checked={onlyChecks}
          onChange={onOnlyChecksChange}
        />
      </Form.Field>
      <span className="flex-1" />
      <Button size="small" type="text" icon={ListTree} onClick={onChanges}>
        {m.batch_view_changes()}
      </Button>
    </WorkbenchFooter>
  );
  const dialog = (
    <TrialDialog
      key={ownId}
      open={trial}
      onClose={() => setTrial(false)}
      detail={detail}
    />
  );

  if (!image)
    return (
      <Workbench title={title}>
        {steps}
        <WorkbenchEmpty title={m.dataset_no_matches()} />
        {dialog}
      </Workbench>
    );
  return (
    <>
      <ImageWorkbench
        title={title}
        model={model}
        review={image.review}
        unclear={image.unclear}
        show={show}
        onShowChange={(next) => setPicked({ digest: current, show: next })}
        onNext={advance}
        stepping={stepping}
        context={{
          steps,
          menu,
          batchId: detail.batch.id,
          actions: finished ? (
            <Button
              render={
                <Link
                  to="/models/$model/changesets"
                  params={{ model: model.id }}
                />
              }
            >
              {m.batch_back_to_list()}
            </Button>
          ) : undefined,
          confirmLabel: advance
            ? m.batch_confirm_next()
            : m.batch_confirm_last(),
          onConfirmed: advance,
        }}
      />
      {dialog}
    </>
  );
}
