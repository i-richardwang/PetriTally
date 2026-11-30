import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { ChangesetReview } from "../../features/annotation/ChangesetReview";
import { getChangesets } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { Page } from "../../ui/Page";

export const Route = createFileRoute("/_workbench/models/$model_/changesets")({
  validateSearch: z.object({ batch: z.uuid().optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ id: search.batch }),
  loader: ({ params, deps }) =>
    getChangesets({ data: { modelId: params.model, id: deps.id } }),
  component: ChangesetsPage,
});
function ChangesetsPage() {
  const data = Route.useLoaderData(),
    navigate = Route.useNavigate();
  return (
    <Page title={m.batch_review()}>
      <ChangesetReview
        key={data.detail?.batch.id}
        data={data}
        select={(batch) => void navigate({ search: { batch } })}
      />
    </Page>
  );
}
