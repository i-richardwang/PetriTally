import { useNavigate } from "@tanstack/react-router";
import { Ban, CheckCheck, FlaskConical, Undo2 } from "lucide-react";

import { updateChangeset } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import type { DropdownItem } from "../../ui/kit/DropdownMenu";
import { confirmModal } from "../../ui/kit/Modal";
import { Text } from "../../ui/kit/Text";
import {
  acceptable,
  type BatchDetail,
  batchImages,
  needsCheck,
  validationImages,
} from "./review-queue";

/** What a reviewer does with changes: accept, reject, or undo an accepted one. */
export type Decision = "apply" | "reject" | "revert";

/**
 * The decisions a batch's review sends, each read again by the page once it
 * is stored, and the commands over the whole batch: accept every
 * high-confidence suggestion (with scanned images that propose nothing),
 * confirm the scanned images that hold nothing to check, revert what was
 * accepted, and reject what is left. Each asks first, naming how many
 * changes and images it touches and whether any is in a validation subset.
 */
export function useBatchCommands(detail: BatchDetail) {
  const action = useAsyncAction();
  const confirmDestructive = useConfirmDestructive();
  const { batch, ops } = detail;
  const decide = (
    kind: Decision,
    selection: { ids?: string[]; images?: string[]; reclassify?: string },
  ) =>
    action.run(
      () => updateChangeset({ data: { id: batch.id, kind, ...selection } }),
      m.batch_failed(),
    );

  const certain = ops.filter((row) => acceptable(row) && !needsCheck(row));
  const images = batchImages(detail);
  const emptyScans = images
    .filter((image) => image.coverage === "apply")
    .map((image) => image.imageId);
  const certainImages = new Set([
    ...certain.map((row) => row.imageId),
    ...emptyScans,
  ]);
  const clean = images
    .filter((image) => image.waiting && image.checks === 0)
    .map((image) => image.imageId);
  const pending = ops.filter((row) => row.status === "pending");
  const revertible =
    ops.some((row) => row.status === "applied") ||
    images.some((image) => image.coverage === "revert");
  const val = validationImages(detail);

  const valNote = (touched: ReadonlySet<string>) => {
    const count = [...touched].filter((id) => val.has(id)).length;
    return count ? m.batch_accept_certain_val({ count }) : null;
  };
  /** Asks before `run`; a decision that fails keeps the question open. */
  const ask = (
    title: string,
    content: (string | null)[],
    okText: string,
    run: () => Promise<{ ok: boolean }>,
  ) =>
    confirmModal({
      title,
      content: (
        <div className="flex flex-col gap-2">
          {content.filter(Boolean).map((line) => (
            <Text key={line}>{line}</Text>
          ))}
        </div>
      ),
      okText,
      onOk: async () => {
        if (!(await run()).ok) throw new Error("not decided");
      },
    });

  const acceptCertain = () =>
    ask(
      certain.length > 0
        ? m.batch_accept_certain_title({
            count: certain.length + emptyScans.length,
          })
        : m.batch_confirm_clean_title({ count: emptyScans.length }),
      [
        certain.length > 0
          ? m.batch_accept_certain_content({ images: certainImages.size })
          : m.batch_confirm_clean_content(),
        valNote(certainImages),
      ],
      m.batch_accept(),
      async () => {
        if (certain.length) {
          const result = await decide("apply", {
            ids: certain.map((row) => row.id),
          });
          if (!result.ok) return result;
        }
        return emptyScans.length
          ? decide("apply", { images: emptyScans })
          : { ok: true };
      },
    );
  const confirmClean = () =>
    ask(
      m.batch_confirm_clean_title({ count: clean.length }),
      [m.batch_confirm_clean_content(), valNote(new Set(clean))],
      m.batch_accept(),
      () => decide("apply", { images: clean }),
    );
  const revertAll = () =>
    confirmDestructive({
      title: m.batch_revert_all_title(),
      content: m.batch_revert_all_content(),
      confirmLabel: m.batch_revert_action(),
      failure: m.batch_failed(),
      onConfirm: async () => {
        await updateChangeset({ data: { id: batch.id, kind: "revert" } });
      },
    });
  const rejectRest = () =>
    confirmDestructive({
      title: m.batch_reject_rest_title({ count: pending.length }),
      content: m.batch_reject_rest_content(),
      confirmLabel: m.batch_reject(),
      failure: m.batch_failed(),
      onConfirm: async () => {
        await updateChangeset({ data: { id: batch.id, kind: "reject" } });
      },
    });

  return {
    busy: action.busy,
    decide,
    certain: certain.length + emptyScans.length,
    clean: clean.length,
    acceptCertain,
    confirmClean,
    menu: ({
      onTrial,
      withClean = false,
      extra = [],
    }: {
      onTrial?: () => void;
      /** Offers to confirm the scanned images that hold nothing to check. */
      withClean?: boolean;
      extra?: DropdownItem[];
    }): DropdownItem[] => [
      ...extra,
      ...(onTrial
        ? [
            {
              key: "trial",
              icon: FlaskConical,
              label: m.batch_trial(),
              onClick: onTrial,
            },
          ]
        : []),
      ...(withClean && clean.length
        ? [
            {
              key: "clean",
              icon: CheckCheck,
              label: m.batch_confirm_clean({ count: clean.length }),
              onClick: confirmClean,
            },
          ]
        : []),
      { type: "divider" as const },
      {
        key: "revert",
        icon: Undo2,
        label: m.batch_revert_all(),
        disabled: !revertible,
        onClick: revertAll,
      },
      {
        key: "reject",
        icon: Ban,
        danger: true,
        label: m.batch_reject_rest(),
        disabled: pending.length === 0,
        onClick: rejectRest,
      },
    ],
  };
}

/**
 * Opens an image of a batch where it is kept: its dataset, its unit, or the
 * model's image page, naming the batch so the page leads back to its review.
 */
export function useOpenImage(detail: BatchDetail) {
  const navigate = useNavigate();
  const fromBatch = detail.batch.id;
  return (imageId: string) => {
    const member = detail.memberships.find((m) => m.imageId === imageId),
      cell = detail.cells.find((c) => c.imageId === imageId);
    if (member)
      return navigate({
        to: "/datasets/$dataset/$digest",
        params: { dataset: member.datasetId, digest: imageId },
        search: { fromBatch },
      });
    if (cell)
      return navigate({
        to: "/experiments/$experiment/$unit",
        params: { experiment: cell.experiment, unit: cell.unit },
        search: { observation: cell.observation, fromBatch },
      });
    return navigate({
      to: "/models/$model/images/$digest",
      params: { model: detail.batch.modelId, digest: imageId },
      search: { fromBatch },
    });
  };
}
