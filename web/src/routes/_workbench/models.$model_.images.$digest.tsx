import { createFileRoute, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import type { ReviewSource } from "../../domain/annotation/schema";
import {
  ImageWorkbench,
  ImageWorkbenchSkeleton,
} from "../../features/annotation/ImageWorkbench";
import { returnToReview } from "../../features/annotation/return-to-review";
import { getAnnotationImage } from "../../functions/review";

/** `fromBatch` names the AI annotation batch whose review opened the image, to lead back. */
export const Route = createFileRoute(
  "/_workbench/models/$model_/images/$digest",
)({
  validateSearch: z.object({
    fromBatch: z.uuid().optional().catch(undefined),
  }),
  loader: async ({ params }) => {
    const view = await getAnnotationImage({
      data: { modelId: params.model, digest: params.digest },
    });
    if (!view) throw notFound();
    return view;
  },
  pendingComponent: ImageWorkbenchSkeleton,
  component: AnnotationImage,
});
function AnnotationImage() {
  const view = Route.useLoaderData();
  const { fromBatch } = Route.useSearch();
  const [show, setShow] = useState<ReviewSource>();
  return (
    <ImageWorkbench
      {...view}
      title={view.review.filename}
      show={show}
      onShowChange={setShow}
      context={returnToReview(view.model.id, fromBatch)}
    />
  );
}
