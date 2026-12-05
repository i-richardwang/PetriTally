import { Link, linkOptions } from "@tanstack/react-router";
import { Columns2, ImageOff } from "lucide-react";
import { useCallback, useEffect, useEffectEvent } from "react";

import type { ModelTag } from "../../domain/corpus/schema";
import {
  analysisFrame,
  baselineDays,
  unitAnalysis,
} from "../../domain/experiments/analysis";
import {
  cellReading,
  imageReview,
} from "../../domain/experiments/cell-reading";
import type {
  ReviewState,
  UnitDetail,
  UnitNavigationEntry,
  UnitPageRequest,
} from "../../domain/experiments/read-model";
import type { ObservationImageRef } from "../../domain/experiments/schema";
import { createImageAnalysisRetry } from "../../functions/experiments";
import { m } from "../../paraglide/messages";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { useStep } from "../../ui/hooks/useStep";
import { ActionIcon } from "../../ui/kit/ActionIcon";
import { Alert } from "../../ui/kit/Alert";
import { Button } from "../../ui/kit/Button";
import {
  Descriptions,
  DescriptionsItem,
  DescriptionsSkeleton,
} from "../../ui/kit/Descriptions";
import { Skeleton } from "../../ui/kit/Skeleton";
import { StatusDot } from "../../ui/kit/Status";
import { Text } from "../../ui/kit/Text";
import { toast } from "../../ui/kit/Toast";
import { ToggleGroup } from "../../ui/kit/ToggleGroup";
import { Stepper } from "../../ui/Stepper";
import { ShellActions } from "../../ui/shell/Shell";
import {
  Workbench,
  WorkbenchEmpty,
  WorkbenchFooter,
  WorkbenchInspector,
  WorkbenchSection,
  WorkbenchSectionSkeleton,
  WorkbenchSkeleton,
} from "../../ui/shell/Workbench";
import {
  ImageSubject,
  ImageWorkbenchSkeleton,
} from "../annotation/ImageWorkbench";
import { useWorkbenchKeys } from "../annotation/keys";
import { CultureMenu } from "./CultureMenu";
import {
  DayComparison,
  DayComparisonSkeleton,
  DayCountsSection,
  referenceDay,
} from "./DayComparison";
import { imageReviewLabel, imageReviewTone, observationLabel } from "./labels";
import { TreatmentName } from "./TreatmentName";
import { UnitBaselineValue } from "./UnitBaseline";
import { UnitMenu } from "./UnitMenu";

export function UnitWorkbench({
  series,
  tags,
  table,
  compare,
  pendingQueue,
  onCompareChange,
}: {
  series: UnitDetail;
  tags: ModelTag[];
  table: UnitPageRequest;
  compare?: string;
  pendingQueue?: {
    previous: { unit: string; observation: string } | null;
    next: { unit: string; observation: string } | null;
    nextPending: { unit: string; observation: string } | null;
    position: { index: number; total: number };
  } | null;
  onCompareChange: (observation: string | undefined) => void;
}) {
  const { experiment, unit, treatments, navigation, shown } = series;

  useRouteRefresh(
    5000,
    shown !== null &&
      ((shown.effectiveVersionId !== null &&
        shown.review.detection === null &&
        shown.review.annotation === null &&
        shown.failure === null) ||
        shown.review.progress !== null),
  );

  const treatment = treatments.find((item) => item.id === unit.treatment)!;
  const title = m.unit_title({
    code: unit.code,
    experiment: experiment.name,
  });
  const observations = series.observations.map((item) => item.observation);
  const frame = analysisFrame(experiment, observations);
  const analysis = unitAnalysis(unit, series.observations, frame);
  const facts = (
    <>
      <DescriptionsItem label={m.treatment_label()}>
        <TreatmentName treatment={treatment} />
      </DescriptionsItem>
      <DescriptionsItem label={m.unit_baseline()}>
        <UnitBaselineValue
          baseline={analysis.baseline}
          observations={observations}
        />
      </DescriptionsItem>
    </>
  );

  const photographed = series.observations.filter((item) => item.image);
  // Include the active observation even if empty; exclude `compare` to avoid self-comparison.
  const days = series.observations.filter(
    (item) =>
      (item.image ||
        item.manual ||
        item.observation.id === series.observation) &&
      item.observation.id !== compare,
  );
  const reference = series.observations.find(
    (item) => item.observation.id === compare,
  );

  const picturesOf = useCallback(
    (loaderData: unknown) => framedPictures(loaderData, compare),
    [compare],
  );
  const { pending, step, warm } = useStep(picturesOf);
  const unitTarget = (target: UnitNavigationEntry | null) =>
    target
      ? linkOptions({
          to: "/experiments/$experiment/$unit",
          params: { experiment: experiment.id, unit: target.id },
          search: {
            observation: series.observation ?? undefined,
            compare,
          },
        })
      : undefined;
  const photoTarget = (photo: { unit: string; observation: string } | null) =>
    photo
      ? linkOptions({
          to: "/experiments/$experiment/$unit",
          params: { experiment: experiment.id, unit: photo.unit },
          search: {
            queue: "pending",
            observation: photo.observation,
            treatment: undefined,
          },
        })
      : undefined;
  const previousTarget = pendingQueue
    ? photoTarget(pendingQueue.previous)
    : unitTarget(navigation.previous);
  const nextTarget = pendingQueue
    ? photoTarget(pendingQueue.next)
    : unitTarget(navigation.next);
  const dayAt = days.findIndex(
    (item) => item.observation.id === series.observation,
  );
  const dayTarget = (observation: string | undefined) =>
    observation === undefined
      ? undefined
      : linkOptions({
          to: "/experiments/$experiment/$unit",
          params: { experiment: experiment.id, unit: unit.id },
          search: {
            observation,
            compare,
            queue: pendingQueue ? "pending" : undefined,
          },
        });
  const neighbors = [
    previousTarget,
    nextTarget,
    dayTarget(days[dayAt - 1]?.observation.id),
    dayTarget(days[dayAt + 1]?.observation.id),
  ];
  const warmNeighbors = useEffectEvent(() => {
    for (const target of neighbors) if (target) void warm(target);
  });
  useEffect(() => warmNeighbors(), [unit.id, series.observation]);
  const toward = (target: (typeof neighbors)[number]) =>
    target ? () => step(target) : undefined;
  const toUnit = (target: UnitNavigationEntry | null) =>
    toward(unitTarget(target));
  const toDay = (observation: string | undefined) =>
    toward(dayTarget(observation));
  const previousUnit = toward(previousTarget);
  const nextUnit = toward(nextTarget);
  const toggleCompare =
    reference || photographed.length > 1
      ? () =>
          onCompareChange(
            reference
              ? undefined
              : referenceDay(series.observations, series.observation),
          )
      : undefined;
  useWorkbenchKeys({
    ArrowLeft: previousUnit,
    ArrowRight: nextUnit,
    ArrowUp: toDay(days[dayAt - 1]?.observation.id),
    ArrowDown: toDay(days[dayAt + 1]?.observation.id),
    c: toggleCompare,
  });

  const menu = (
    <UnitMenu
      experiment={experiment.id}
      unit={unit}
      treatments={treatments}
      observations={observations}
      baselineDays={baselineDays(unit.events, series.observations, frame)}
      canRemove={series.removable}
      image={shown}
      tags={tags}
      table={table}
    />
  );
  const steps = (
    <WorkbenchFooter
      label={pendingQueue ? m.ai_pending_images_tab() : m.unit_steps()}
    >
      <Stepper
        previous={{
          label: pendingQueue ? m.image_previous() : m.unit_previous(),
          onClick: previousUnit,
        }}
        next={{
          label: pendingQueue ? m.image_next() : m.unit_next(),
          onClick: nextUnit,
        }}
      >
        {m.ui_step_position(
          pendingQueue?.position ?? {
            index: navigation.position,
            total: navigation.total,
          },
        )}
      </Stepper>
      {!pendingQueue && navigation.toReview > 0 ? (
        <Text as="span" size="sm" type="tertiary" className="whitespace-nowrap">
          {m.unit_unreviewed_count({ count: navigation.toReview })}
        </Text>
      ) : null}
      <span className="flex-1" />
      {reference ? null : days.length === 1 ? (
        <Text
          as="span"
          size="sm"
          type="secondary"
          className="whitespace-nowrap"
        >
          {observationLabel(days[0].observation)}
        </Text>
      ) : days.length > 1 ? (
        <ToggleGroup
          aria-label={m.observation_list_label()}
          value={series.observation ?? undefined}
          options={days.map(({ observation, image }) => ({
            value: observation.id,
            label: observationLabel(observation),
            // Key by unit ID so stepping across units resets the dot instead of animating transitions.
            mark: image ? (
              <ReviewDot key={unit.id} review={imageReview(image)} />
            ) : undefined,
          }))}
          onChange={(observation) => void toDay(observation)?.()}
        />
      ) : null}
      {toggleCompare ? (
        <ActionIcon
          icon={Columns2}
          size="small"
          title={m.unit_compare()}
          tooltipProps={{ hotkey: "c" }}
          pressed={reference !== undefined}
          onClick={toggleCompare}
        />
      ) : null}
    </WorkbenchFooter>
  );
  const culture = (
    <WorkbenchSection title={m.unit_culture_status()}>
      <div className="flex">
        <CultureMenu
          experiment={experiment.id}
          unit={unit}
          observations={observations}
        />
      </div>
    </WorkbenchSection>
  );

  const inView = series.observations.find(
    (item) => item.observation.id === series.observation,
  );
  if (reference) {
    return (
      <Workbench title={title}>
        {steps}
        <ShellActions>{menu}</ShellActions>
        <WorkbenchInspector>
          <DayCountsSection
            modelId={experiment.modelId}
            reference={reference}
            inView={inView}
            analysis={(day) => analysis.days[series.observations.indexOf(day)]!}
          />
          {culture}
          <WorkbenchSection title={m.details_label()}>
            <Descriptions>{facts}</Descriptions>
          </WorkbenchSection>
        </WorkbenchInspector>
        <DayComparison
          // Reset zoom/pan state when switching units.
          key={unit.id}
          reference={reference}
          inView={inView}
          observations={series.observations}
          pending={pending}
          onReferenceChange={onCompareChange}
          onInViewChange={(observation) => void toDay(observation)?.()}
        />
      </Workbench>
    );
  }

  if (!shown) {
    const counted = inView ? cellReading(inView, inView.observation) : null;
    const missing = series.observation
      ? {
          title: m.unit_no_image_on_day(),
          description: counted
            ? m.unit_counted_on_day({ count: counted.count })
            : m.unit_no_image_on_day_description(),
        }
      : {
          title: m.unit_no_image(),
          description: m.unit_no_image_description(),
        };
    return (
      <Workbench title={title}>
        {steps}
        <ShellActions>{menu}</ShellActions>
        <WorkbenchEmpty
          icon={ImageOff}
          title={missing.title}
          description={missing.description}
          action={
            <Button
              render={
                <Link
                  to="/experiments/$experiment"
                  params={{ experiment: experiment.id }}
                />
              }
            >
              {m.unit_open_experiment()}
            </Button>
          }
        />
      </Workbench>
    );
  }

  return (
    <Workbench title={title}>
      {steps}
      <ImageSubject
        key={`${shown.model.id}:${shown.review.ref.digest}`}
        model={shown.model}
        review={shown.review}
        unclear={shown.unclear}
        onNext={
          pendingQueue
            ? toward(photoTarget(pendingQueue.nextPending))
            : toUnit(navigation.nextToReview)
        }
        stepping={pending}
        context={{
          queue: !!pendingQueue,
          menu,
          counted: shown.observation.countedClasses,
          alert: shown.failure ? (
            <Alert
              type="error"
              title={m.unit_detection_failed()}
              detail={shown.failure.error}
              action={<RetryButton image={shown.ref} />}
            />
          ) : undefined,
          sections: culture,
          facts,
        }}
      />
    </Workbench>
  );
}

export function UnitWorkbenchSkeleton({
  comparing = false,
}: {
  comparing?: boolean;
}) {
  if (comparing) {
    return (
      <WorkbenchSkeleton
        actions={<Skeleton.Button icon />}
        subject={<DayComparisonSkeleton />}
      >
        <WorkbenchSectionSkeleton>
          <DescriptionsSkeleton justified rows={3} />
        </WorkbenchSectionSkeleton>
        <WorkbenchSectionSkeleton>
          <Skeleton.Button size="small" />
        </WorkbenchSectionSkeleton>
        <WorkbenchSectionSkeleton>
          <DescriptionsSkeleton rows={2} />
        </WorkbenchSectionSkeleton>
      </WorkbenchSkeleton>
    );
  }
  return (
    <ImageWorkbenchSkeleton
      actions={<Skeleton.Button icon />}
      facts={2}
      sections={
        <WorkbenchSectionSkeleton>
          <Skeleton.Button size="small" />
        </WorkbenchSectionSkeleton>
      }
    />
  );
}

function framedPictures(
  loaderData: unknown,
  compare: string | undefined,
): string[] {
  const series = loaderData as UnitDetail | undefined;
  if (!series) return [];
  return series.observations.flatMap(({ observation, image }) =>
    image &&
    (observation.id === series.observation || observation.id === compare)
      ? [image.digest]
      : [],
  );
}

function ReviewDot({ review }: { review: ReviewState }) {
  return (
    <StatusDot
      tone={imageReviewTone(review)}
      label={imageReviewLabel(review)}
    />
  );
}

function RetryButton({ image }: { image: ObservationImageRef }) {
  const action = useAsyncAction();
  return (
    <Button
      size="small"
      loading={action.busy}
      onClick={() => {
        void action.run(
          () => createImageAnalysisRetry({ data: image }),
          m.unit_photo_not_recounted(),
          { onSuccess: () => toast.success(m.unit_photo_count_queued()) },
        );
      }}
    >
      {m.unit_retry()}
    </Button>
  );
}
