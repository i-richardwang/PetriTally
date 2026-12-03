import { createFileRoute, linkOptions, notFound } from "@tanstack/react-router";
import { z } from "zod";

import { ChangesetReview } from "../../features/annotation/ChangesetReview";
import { ImageWorkbenchSkeleton } from "../../features/annotation/ImageWorkbench";
import {
  type BatchView,
  batchTitle,
} from "../../features/annotation/review-queue";
import { SweepReview } from "../../features/annotation/SweepReview";
import { modelCrumbs } from "../../features/models/crumbs";
import { getChangeset } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";
import { useStep } from "../../ui/hooks/useStep";

/**
 * `view` picks how the batch is reviewed (an initial scan opens image by
 * image, a calibration change by change), `image` the image on view in the
 * image view, and `checks` keeps that view to images with something to check.
 */
const batchSearchSchema = z.object({
  view: z.enum(["image", "changes"]).optional().catch(undefined),
  image: z.string().optional().catch(undefined),
  checks: z.boolean().optional().catch(undefined),
});

/** The picture the batch's image view frames. */
const shownPictures = (loaderData: unknown) => {
  const view = loaderData as BatchView | undefined;
  return view?.image ? [view.image.review.ref.digest] : [];
};

export const Route = createFileRoute(
  "/_workbench/models/$model_/changesets/$batch",
)({
  validateSearch: batchSearchSchema,
  loaderDeps: ({ search }) => ({ view: search.view, image: search.image }),
  loader: async ({ params, deps }) => {
    const view = await getChangeset({
      data: {
        modelId: params.model,
        id: params.batch,
        view: deps.view,
        image: deps.image,
      },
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
          label: m.batch_review(),
          href: `/models/${view.model.id}/changesets`,
        },
        { label: batchTitle(view.summary) },
        ...(view.image && (view.summary.images > 1 || view.summary.title)
          ? [{ label: view.image.review.filename }]
          : []),
      ];
    },
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: documentTitle(
          loaderData &&
            m.batch_review_title({ batch: batchTitle(loaderData.summary) }),
        ),
      },
    ],
  }),
  pendingComponent: ImageWorkbenchSkeleton,
  component: BatchPage,
});

function BatchPage() {
  const view = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { pending, step } = useStep(shownPictures);
  const title = batchTitle(view.summary);
  const target = (image: string, checks = search.checks) =>
    linkOptions({
      to: "/models/$model/changesets/$batch",
      params: { model: view.model.id, batch: view.summary.id },
      search: { view: "image" as const, image, checks },
    });
  // Not keyed by batch: stepping from one initial scan to the next keeps the
  // workbench's frame, as stepping between the images of one batch does.
  if (view.view === "image")
    return (
      <SweepReview
        view={view}
        title={title}
        onlyChecks={!!search.checks}
        onOnlyChecksChange={(checks) =>
          void navigate({
            search: (previous) => ({
              ...previous,
              checks: checks || undefined,
            }),
            replace: true,
          })
        }
        stepTo={(image) => step(target(image))}
        stepToBatch={(batch) =>
          step(
            linkOptions({
              to: "/models/$model/changesets/$batch",
              params: { model: view.model.id, batch },
              search: { view: "image" as const, checks: search.checks },
            }),
          )
        }
        stepping={pending}
        onChanges={() => void navigate({ search: { view: "changes" } })}
      />
    );
  return (
    <ChangesetReview
      key={view.summary.id}
      view={view}
      title={title}
      onWholeImage={
        view.summary.initial
          ? () => void navigate({ search: { view: "image" } })
          : undefined
      }
    />
  );
}
