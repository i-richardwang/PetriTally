import { Link } from "@tanstack/react-router";

import type { AiReviewSummary } from "../../domain/models/read-model";
import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { Alert } from "../../ui/kit/Alert";
import { Button } from "../../ui/kit/Button";
import { Flexbox } from "../../ui/kit/Flex";

export function AiReviewNotice({
  model,
  summary,
}: {
  model: Model;
  summary: AiReviewSummary;
}) {
  if (!summary.firstPendingImage) return null;
  return (
    <Alert
      type="warning"
      title={m.ai_pending_images_title({ count: summary.pendingImages })}
      action={
        <Flexbox horizontal align="center" gap={6}>
          <Button
            size="small"
            render={
              <Link
                to="/models/$model/changesets"
                params={{ model: model.id }}
              />
            }
          >
            {m.ai_view_queue()}
          </Button>
          <Button
            type="primary"
            size="small"
            render={
              <Link
                to="/models/$model/images/$digest"
                params={{ model: model.id, digest: summary.firstPendingImage }}
                search={{ queue: "pending" }}
              />
            }
          >
            {m.ai_start_review()}
          </Button>
        </Flexbox>
      }
    />
  );
}
