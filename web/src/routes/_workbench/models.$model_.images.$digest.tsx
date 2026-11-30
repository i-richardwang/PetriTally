import { createFileRoute, notFound } from "@tanstack/react-router";
import { useState } from "react";

import type { ReviewSource } from "../../domain/annotation/schema";
import {
  ImageWorkbench,
  ImageWorkbenchSkeleton,
} from "../../features/annotation/ImageWorkbench";
import { getAnnotationImage } from "../../functions/review";

export const Route = createFileRoute(
  "/_workbench/models/$model_/images/$digest",
)({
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
  const [show, setShow] = useState<ReviewSource>();
  return (
    <ImageWorkbench
      {...view}
      title={view.review.filename}
      show={show}
      onShowChange={setShow}
    />
  );
}
