import {
  createFileRoute,
  Link,
  linkOptions,
  notFound,
} from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";

import {
  ImageWorkbench,
  ImageWorkbenchSkeleton,
} from "../../features/annotation/ImageWorkbench";
import { useWorkbenchKeys } from "../../features/annotation/keys";
import { returnToReview } from "../../features/annotation/return-to-review";
import { modelCrumbs } from "../../features/models/crumbs";
import { getAnnotationImage } from "../../functions/review";
import { m } from "../../paraglide/messages";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { useStep } from "../../ui/hooks/useStep";
import { Button } from "../../ui/kit/Button";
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
    fromBatch: z.uuid().optional().catch(undefined),
    queue: z.literal("pending").optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ queue: search.queue }),
  loader: async ({ params, deps }) => {
    const view = await getAnnotationImage({
      data: {
        modelId: params.model,
        digest: params.digest,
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
  pendingComponent: ImageWorkbenchSkeleton,
  component: AnnotationImage,
});
function AnnotationImage() {
  const view = Route.useLoaderData();
  const search = Route.useSearch();
  const { pending, step } = useStep(shownPictures);
  useRouteRefresh(5000, view.review.progress !== null);
  const go = (digest?: string) =>
    digest
      ? () =>
          step(
            linkOptions({
              to: "/models/$model/images/$digest",
              params: { model: view.model.id, digest },
              search,
            }),
          )
      : undefined;
  const previous = go(view.queue?.previous);
  const next = go(view.queue?.next);
  useWorkbenchKeys({ ArrowLeft: previous, ArrowRight: next });
  return (
    <ImageWorkbench
      {...view}
      title={view.review.filename}
      stepping={pending}
      onNext={go(view.queue?.nextPending)}
      context={
        view.queue
          ? {
              queue: true,
              actions: (
                <Button
                  type="text"
                  icon={ArrowLeft}
                  render={
                    <Link
                      to="/models/$model/changesets"
                      params={{ model: view.model.id }}
                    />
                  }
                >
                  {m.ai_pending_images_tab()}
                </Button>
              ),
              steps: (
                <WorkbenchFooter label={m.ai_pending_images_tab()}>
                  <Stepper
                    previous={{ label: m.image_previous(), onClick: previous }}
                    next={{ label: m.image_next(), onClick: next }}
                  >
                    {m.ui_step_position(view.queue.position)}
                  </Stepper>
                </WorkbenchFooter>
              ),
            }
          : returnToReview(view.model.id, search.fromBatch)
      }
    />
  );
}
