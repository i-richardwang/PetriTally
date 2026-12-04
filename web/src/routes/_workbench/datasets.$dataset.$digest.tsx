import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";

import type { DatasetImageDetail } from "../../domain/datasets/read-model";
import { datasetImageRefSchema } from "../../domain/datasets/schema";
import { ImageWorkbenchSkeleton } from "../../features/annotation/ImageWorkbench";
import { DatasetImageWorkbench } from "../../features/datasets/DatasetImageWorkbench";
import { datasetCrumbs } from "../../features/models/crumbs";
import { getDatasetImageDetail } from "../../functions/datasets";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";

const datasetImageSearchSchema = z.object({
  pendingAi: z.boolean().optional().catch(undefined),
  show: z.literal("detection").optional().catch(undefined),
});

export const Route = createFileRoute("/_workbench/datasets/$dataset/$digest")({
  validateSearch: datasetImageSearchSchema,
  loaderDeps: ({ search }) => ({ pendingAi: search.pendingAi }),
  loader: async ({ params, deps }) => {
    const ref = datasetImageRefSchema.safeParse(params);
    if (!ref.success) throw notFound();
    const view = await getDatasetImageDetail({
      data: { ...ref.data, pendingAi: deps.pendingAi },
    });
    if (!view) throw notFound();
    return view;
  },
  staticData: {
    crumbs: ({ loaderData }) => {
      const { dataset, model, review } = loaderData as DatasetImageDetail;
      return [...datasetCrumbs(model, dataset), { label: review.filename }];
    },
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: documentTitle(
          loaderData &&
            m.image_title({
              file: loaderData.review.filename,
              dataset: loaderData.dataset.name,
            }),
        ),
      },
    ],
  }),
  pendingComponent: ImageWorkbenchSkeleton,
  component: DatasetImagePage,
});

function DatasetImagePage() {
  const view = Route.useLoaderData();
  const { pendingAi, show } = Route.useSearch();
  return (
    <DatasetImageWorkbench
      view={view}
      pendingAi={pendingAi}
      compareDetection={show === "detection"}
    />
  );
}
