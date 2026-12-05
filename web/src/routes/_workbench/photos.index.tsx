import { createFileRoute } from "@tanstack/react-router";

import { InboxPhotosTable } from "../../features/photos/InboxPhotosTable";
import { InboxUpload } from "../../features/photos/InboxUpload";
import { clearPhotos, getInboxPhotos } from "../../functions/photos";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { Button } from "../../ui/kit/Button";
import { PageHeaderSkeleton, TableSkeleton } from "../../ui/kit/PageSkeleton";
import { Page, PageColumnSkeleton } from "../../ui/Page";

export const Route = createFileRoute("/_workbench/photos/")({
  loader: () => getInboxPhotos(),
  staticData: { crumbs: () => [{ label: m.photos_label() }] },
  head: () => ({
    meta: [{ title: documentTitle(m.photos_label()) }],
  }),
  pendingComponent: () => (
    <PageColumnSkeleton>
      <PageHeaderSkeleton description />
      <TableSkeleton />
    </PageColumnSkeleton>
  ),
  component: PhotosPage,
});

function PhotosPage() {
  const photos = Route.useLoaderData();
  const action = useAsyncAction();
  return (
    <Page
      title={m.photos_label()}
      description={m.photos_description()}
      actions={
        photos.length > 0 && (
          <Button
            disabled={action.busy}
            onClick={() =>
              void action.run(() => clearPhotos(), m.inbox_remove_failed())
            }
          >
            {m.inbox_clear()}
          </Button>
        )
      }
    >
      <InboxUpload />
      <InboxPhotosTable photos={photos} />
    </Page>
  );
}
