import { Link } from "@tanstack/react-router";
import { Lock, LockOpen } from "lucide-react";
import { type ReactNode, useState } from "react";

import { openChecks } from "../../domain/annotation/checks";
import {
  availableSources,
  type Review,
} from "../../domain/annotation/readings";
import type { ReviewSource } from "../../domain/annotation/schema";
import { tally } from "../../domain/models/classes";
import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { ActionIcon } from "../../ui/kit/ActionIcon";
import { Alert } from "../../ui/kit/Alert";
import { Button } from "../../ui/kit/Button";
import { DescriptionsSkeleton } from "../../ui/kit/Descriptions";
import { StatisticHeroSkeleton } from "../../ui/kit/Statistic";
import { Status } from "../../ui/kit/Status";
import { ToolbarButton, ToolbarSeparator } from "../../ui/kit/Toolbar";
import { Tooltip } from "../../ui/kit/Tooltip";
import { ShellActions } from "../../ui/shell/Shell";
import {
  Workbench,
  WorkbenchAlert,
  WorkbenchInspector,
  WorkbenchSection,
  WorkbenchSectionSkeleton,
  WorkbenchSkeleton,
  WorkbenchStatus,
  WorkbenchToolbar,
} from "../../ui/shell/Workbench";
import {
  ImageViewport,
  type ViewportFocus,
} from "../../ui/viewport/ImageViewport";
import { UnclearAlert, UnclearSection } from "../images/unclear";
import { ChecksLayer, EditableBoxLayer } from "./box-layers";
import { ChecksSection, CountsSection, DetailsSection } from "./inspector";
import { usePeekKey, useSaveKey, useWorkbenchKeys } from "./keys";
import { standingStatus } from "./labels";
import type { LayerKey } from "./layers";
import { setEditLocked, useEditLocked } from "./lock";
import { useImageSession } from "./session";
import { EditTools, LayerControls } from "./tools";
import type { ImageWorkbenchContext } from "./types";

interface ImageSubjectProps {
  model: Model;
  review: Review;
  unclear: boolean;
  show?: ReviewSource;
  onShowChange: (source: ReviewSource | undefined) => void;
  onNext?: () => unknown;
  stepping?: boolean;
  context?: ImageWorkbenchContext;
}

export function ImageWorkbench({
  title,
  ...subject
}: ImageSubjectProps & { title: string }) {
  return (
    <Workbench title={title}>
      {subject.context?.steps}
      <ImageSubject
        key={`${subject.model.id}:${subject.review.ref.digest}`}
        {...subject}
      />
    </Workbench>
  );
}

export function ImageWorkbenchSkeleton({
  actions,
  facts = 0,
  sections,
}: {
  actions?: ReactNode;
  facts?: number;
  sections?: ReactNode;
}) {
  return (
    <WorkbenchSkeleton actions={actions}>
      <WorkbenchSection>
        <StatisticHeroSkeleton size="compact" />
        <DescriptionsSkeleton justified rows={2} />
      </WorkbenchSection>
      {sections}
      <WorkbenchSectionSkeleton>
        <DescriptionsSkeleton rows={facts + 1} />
      </WorkbenchSectionSkeleton>
    </WorkbenchSkeleton>
  );
}

const NOTHING_DRAWN: ReadonlySet<LayerKey> = new Set();

export function ImageSubject({
  model,
  review,
  unclear,
  show,
  onShowChange,
  onNext,
  stepping = false,
  context = {},
}: ImageSubjectProps) {
  const [layers, setLayers] = useState<ReadonlySet<LayerKey>>(
    () => new Set(["boxes", "checks"]),
  );
  const peeking = usePeekKey();
  const drawn = peeking ? NOTHING_DRAWN : layers;
  const sources = availableSources(review);
  const shown = show && sources.includes(show) ? show : (sources[0] ?? null);
  const locked = useEditLocked();
  const session = useImageSession({ review, shown, model, locked });
  const { standing, saving, instances } = session;
  const checks =
    review.proposal && session.origin === "proposal"
      ? openChecks(review.proposal, instances)
      : [];
  // Increment count so stepping re-focuses the viewport even if the same check index is revisited.
  const [visit, setVisit] = useState<{ at: number; count: number } | null>(
    null,
  );
  const checkAt = visit && visit.at < checks.length ? visit.at : null;
  const focus: ViewportFocus | null =
    checkAt === null
      ? null
      : { key: String(visit!.count), region: checks[checkAt]!.bbox };
  const stepCheck = (index: number) =>
    setVisit((previous) => ({
      at: (index + checks.length) % checks.length,
      count: (previous?.count ?? 0) + 1,
    }));

  const unverified = !review.complete;
  const status = standingStatus(standing, review);
  const confirm = async (complete?: true) => {
    if (!(await session.confirm(complete))) return;
    onShowChange(undefined);
    if (complete) await context.onConfirmed?.();
  };
  const ready = !saving && !session.conflict;
  const dirty = standing === "edited";
  const save = () => confirm();
  const confirmWhole = () => confirm(true);
  const primary = dirty
    ? unverified
      ? {
          label: context.confirmLabel ?? m.annotation_save_confirm(),
          run: confirmWhole,
        }
      : { label: m.save_action(), run: save }
    : standing !== "reviewed" || unverified
      ? {
          label:
            context.confirmLabel ??
            (unverified
              ? m.annotation_confirm_complete()
              : m.annotation_confirm()),
          run: confirmWhole,
        }
      : onNext && { label: m.annotation_next_unreviewed(), run: onNext };
  useWorkbenchKeys({ Enter: primary && ready ? primary.run : undefined });
  useSaveKey(dirty && ready ? save : undefined);

  return (
    <>
      <WorkbenchStatus>
        <Status tone={status.tone}>{status.label()}</Status>
      </WorkbenchStatus>
      <ShellActions>
        {standing === "edited" ? (
          <Button type="text" disabled={saving} onClick={session.discard}>
            {m.annotation_discard_edits()}
          </Button>
        ) : null}
        {context.actions}
        {dirty && unverified && (
          <Tooltip hotkey="mod+s" placement="bottom">
            <Button type="text" disabled={!ready} onClick={save}>
              {m.annotation_save_draft()}
            </Button>
          </Tooltip>
        )}
        {primary ? (
          <Tooltip
            hotkey={dirty && !unverified ? "mod+s" : "enter"}
            placement="bottom"
          >
            <Button
              type="primary"
              loading={saving}
              disabled={session.conflict !== null}
              onClick={primary.run}
            >
              {primary.label}
            </Button>
          </Tooltip>
        ) : null}
        <div inert={saving || undefined} className="contents">
          {context.menu}
        </div>
      </ShellActions>
      {session.conflict ? (
        <WorkbenchAlert>
          <Alert
            type="warning"
            title={m.annotation_conflict()}
            description={m.annotation_conflict_description()}
            action={
              <Button size="small" onClick={session.conflict.reload}>
                {m.annotation_reload()}
              </Button>
            }
          />
        </WorkbenchAlert>
      ) : null}
      {context.alert ? <WorkbenchAlert>{context.alert}</WorkbenchAlert> : null}
      {review.calibration && review.calibration.id !== context.batchId ? (
        <WorkbenchAlert>
          <Alert
            type="warning"
            title={m.batch_calibration_title()}
            action={
              <Button
                size="small"
                render={
                  <Link
                    to="/models/$model/changesets/$batch"
                    params={{ model: model.id, batch: review.calibration.id }}
                  />
                }
              >
                {m.batch_calibration_open()}
              </Button>
            }
          />
        </WorkbenchAlert>
      ) : null}
      {unclear ? (
        <WorkbenchAlert>
          <UnclearAlert />
        </WorkbenchAlert>
      ) : null}
      <WorkbenchToolbar label={m.annotation_tools()} inert={saving}>
        <ToolbarButton
          render={
            <ActionIcon
              icon={locked ? LockOpen : Lock}
              size="small"
              title={locked ? m.annotation_unlock() : m.annotation_lock()}
              tooltipProps={{ placement: "bottom" }}
              onClick={() => {
                session.setSelectedId(null);
                setEditLocked(!locked);
              }}
            />
          }
        />
        {locked ? null : (
          <>
            <ToolbarSeparator />
            <EditTools
              classes={model.classes}
              tally={tally(instances)}
              boxClass={session.boxClass}
              onClassChange={session.changeClass}
              history={session.history}
              onUndo={session.undo}
              onRedo={session.redo}
              canDelete={session.selectedId !== null}
              onDelete={session.deleteSelected}
            />
          </>
        )}
      </WorkbenchToolbar>
      <WorkbenchInspector>
        <CountsSection
          classes={model.classes}
          counted={context.counted ?? model.classes}
          counts={tally(instances)}
          review={review}
          shown={shown}
          onShowChange={onShowChange}
        />
        <ChecksSection
          review={review}
          checks={checks.length}
          at={checkAt}
          onStep={stepCheck}
        />
        {context.sections}
        <UnclearSection digest={review.ref.digest} unclear={unclear} />
        <DetailsSection review={review} facts={context.facts} />
      </WorkbenchInspector>
      <ImageViewport
        image={{
          digest: review.ref.digest,
          width: review.width,
          height: review.height,
        }}
        filename={review.filename}
        focus={focus}
        pending={stepping}
        controls={
          <LayerControls
            available={
              review.proposal ? ["boxes", "ids", "checks"] : ["boxes", "ids"]
            }
            layers={layers}
            onLayersChange={setLayers}
          />
        }
      >
        <EditableBoxLayer
          image={review}
          classes={model.classes}
          instances={instances}
          layers={drawn}
          panning={session.panning || saving || locked}
          activeClass={session.activeClass}
          selectedId={session.selectedId}
          onSelect={session.setSelectedId}
          onClassChange={session.changeClass}
          onInstancesChange={session.replaceInstances}
        />
        <ChecksLayer image={review} checks={checks} layers={drawn} />
      </ImageViewport>
    </>
  );
}
