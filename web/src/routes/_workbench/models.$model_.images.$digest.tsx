import {
  createFileRoute,
  Link,
  linkOptions,
  notFound,
} from "@tanstack/react-router";
import { ArrowLeft, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { z } from "zod";

import {
  identifierLabel,
  resourceIdSchema,
} from "../../domain/identifiers/schema";
import {
  ImageWorkbench,
  ImageWorkbenchSkeleton,
} from "../../features/annotation/ImageWorkbench";
import { useWorkbenchKeys } from "../../features/annotation/keys";
import { returnToReview } from "../../features/annotation/return-to-review";
import { SampleTags, SplitControl } from "../../features/corpus/SampleControls";
import { modelCrumbs } from "../../features/models/crumbs";
import { removeModelSamplesAction } from "../../functions/corpus";
import { getAnnotationImage } from "../../functions/review";
import { m } from "../../paraglide/messages";
import { PageMenu } from "../../ui/ActionsMenu";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { documentTitle } from "../../ui/documentTitle";
import { useNavigateAfterWrite } from "../../ui/hooks/useNavigateAfterWrite";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { useStep } from "../../ui/hooks/useStep";
import { Alert } from "../../ui/kit/Alert";
import { Button } from "../../ui/kit/Button";
import { DescriptionsItem } from "../../ui/kit/Descriptions";
import { toast } from "../../ui/kit/Toast";
import { Stepper } from "../../ui/Stepper";
import { WorkbenchFooter } from "../../ui/shell/Workbench";

type ImageView = NonNullable<Awaited<ReturnType<typeof getAnnotationImage>>>;
const shownPictures = (data: unknown) => {
  const view = data as ImageView | undefined;
  return view ? [view.review.ref.digest] : [];
};

export const Route = createFileRoute(
  "/_workbench/models/$model_/images/$digest",
)({
  validateSearch: z.object({
    tag: z.uuid().optional().catch(undefined),
    version: resourceIdSchema.optional().catch(undefined),
    show: z.literal("detection").optional().catch(undefined),
    fromBatch: z.uuid().optional().catch(undefined),
    queue: z.literal("pending").optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({
    queue: search.queue,
    tag: search.tag,
    version: search.version,
  }),
  loader: async ({ params, deps }) => {
    if (!/^[0-9a-f]{64}$/.test(params.digest)) throw notFound();
    const view = await getAnnotationImage({
      data: {
        modelId: params.model,
        digest: params.digest,
        tag: deps.tag,
        version: deps.version,
        queue: deps.queue === "pending",
      },
    });
    if (!view) throw notFound();
    return view;
  },
  staticData: {
    crumbs: ({ loaderData }) => {
      const view = loaderData as ImageView;
      return [...modelCrumbs(view.model), { label: view.review.filename }];
    },
  },
  head: ({ loaderData }) => ({
    meta: [{ title: documentTitle(loaderData?.review.filename) }],
  }),
  pendingComponent: ImageWorkbenchSkeleton,
  component: AnnotationImage,
});

function AnnotationImage() {
  const view = Route.useLoaderData();
  const search = Route.useSearch();
  const confirmDestructive = useConfirmDestructive();
  const navigateAfterWrite = useNavigateAfterWrite();
  const { pending, step, warm } = useStep(shownPictures);
  useRouteRefresh(
    5000,
    ((view.hasCurrentVersion || !!view.selectedVersionId) &&
      view.review.detection === null &&
      view.review.annotation === null) ||
      view.review.progress !== null,
  );
  const targetOf = (digest?: string) =>
    digest
      ? linkOptions({
          to: "/models/$model/images/$digest",
          params: { model: view.model.id, digest },
          search,
        })
      : undefined;
  const navigation = view.queue ?? view.corpus?.steps;
  const previousTarget = targetOf(navigation?.previous);
  const nextTarget = targetOf(navigation?.next);
  const warmNeighbors = useEffectEvent(() => {
    for (const target of [previousTarget, nextTarget]) {
      if (target) void warm(target);
    }
  });
  useEffect(() => warmNeighbors(), [view.review.ref.digest]);
  const go = (digest?: string) => {
    const target = targetOf(digest);
    return target ? () => step(target) : undefined;
  };
  const previous = go(navigation?.previous);
  const next = go(navigation?.next);
  useWorkbenchKeys({ ArrowLeft: previous, ArrowRight: next });

  const sample = view.corpus?.sample;
  const removeMenu = sample ? (
    <PageMenu
      label={m.item_actions({ name: sample.filename })}
      items={[
        {
          key: "remove",
          icon: Trash2,
          danger: true,
          label: m.remove_action(),
          onClick: () =>
            confirmDestructive({
              title: m.corpus_remove_title({
                file: sample.filename,
                dataset: view.model.id,
              }),
              confirmLabel: m.remove_action(),
              failure: m.corpus_image_not_removed(),
              invalidate: false,
              onConfirm: async () => {
                await removeModelSamplesAction({
                  data: { model: view.model.id, digests: [sample.digest] },
                });
              },
              onSuccess: () => {
                toast.success(
                  m.corpus_image_removed({
                    file: sample.filename,
                    dataset: view.model.id,
                  }),
                );
                const fallbackDigest = navigation?.next ?? navigation?.previous;
                void navigateAfterWrite(
                  fallbackDigest
                    ? {
                        to: "/models/$model/images/$digest",
                        params: {
                          model: view.model.id,
                          digest: fallbackDigest,
                        },
                        search,
                      }
                    : {
                        to: "/models/$model",
                        params: { model: view.model.id },
                        search: { tab: "samples", tag: search.tag },
                      },
                );
              },
            }),
        },
      ]}
    />
  ) : undefined;

  return (
    <ImageWorkbench
      {...view}
      compareDetection={search.show === "detection"}
      title={view.review.filename}
      stepping={pending}
      onNext={go(navigation?.nextPending)}
      context={{
        alert: view.selectedVersionId && (
          <Alert
            type="info"
            title={m.version_image_inspecting({
              version: identifierLabel(view.selectedVersionId),
            })}
            action={
              <Button
                size="small"
                render={
                  <Link
                    to="/models/$model"
                    params={{ model: view.model.id }}
                    search={{ version: view.selectedVersionId }}
                  />
                }
              >
                {m.version_image_return()}
              </Button>
            }
          />
        ),
        ...(navigation || view.corpus
          ? {
              queue: !!view.queue,
              menu: removeMenu,
              facts: view.corpus ? (
                <>
                  <DescriptionsItem label={m.photo_batch_column_dimensions()}>
                    {m.photo_batch_dimensions({
                      width: view.review.width,
                      height: view.review.height,
                    })}
                  </DescriptionsItem>
                  <DescriptionsItem label={m.corpus_dish_label()}>
                    {view.corpus.sample.dish
                      ? m.corpus_dish()
                      : m.corpus_dish_absent()}
                  </DescriptionsItem>
                  <DescriptionsItem label={m.image_split()}>
                    <SplitControl
                      model={view.model.id}
                      sample={view.corpus.sample}
                    />
                  </DescriptionsItem>
                  {view.corpus.tags.length > 0 ? (
                    <DescriptionsItem label={m.corpus_tags()}>
                      <SampleTags
                        model={view.model.id}
                        tags={view.corpus.tags}
                        sample={view.corpus.sample}
                      />
                    </DescriptionsItem>
                  ) : null}
                </>
              ) : undefined,
              actions: (
                <Button
                  type="text"
                  icon={ArrowLeft}
                  render={
                    <Link
                      to={
                        view.queue
                          ? "/models/$model/changesets"
                          : "/models/$model"
                      }
                      search={
                        view.queue ? {} : { tab: "samples", tag: search.tag }
                      }
                      params={{ model: view.model.id }}
                    />
                  }
                >
                  {view.queue ? m.ai_pending_images_tab() : m.corpus_samples()}
                </Button>
              ),
              steps: navigation && (
                <WorkbenchFooter
                  label={
                    view.queue ? m.ai_pending_images_tab() : m.corpus_samples()
                  }
                >
                  <Stepper
                    previous={{ label: m.image_previous(), onClick: previous }}
                    next={{ label: m.image_next(), onClick: next }}
                  >
                    {m.ui_step_position(navigation.position)}
                  </Stepper>
                </WorkbenchFooter>
              ),
            }
          : returnToReview(view.model.id, search.fromBatch)),
      }}
    />
  );
}
