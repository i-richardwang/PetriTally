import { Link } from "@tanstack/react-router";

import type { AiReviewSummary } from "../../domain/models/read-model";
import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { Alert } from "../../ui/kit/Alert";
import { Button } from "../../ui/kit/Button";

/**
 * What the AI has proposed for the model and still waits on a person: the
 * batches, their changes and how many need a closer look, with the way into
 * their review. Nothing shows while nothing waits.
 */
export function AiReviewNotice({
  model,
  summary,
}: {
  model: Model;
  summary: AiReviewSummary;
}) {
  if (summary.pendingBatches === 0) return null;
  return (
    <Alert
      type="warning"
      title={m.batch_notice_title({ count: summary.pendingBatches })}
      description={
        summary.pendingChanges > 0
          ? m.batch_notice_description({
              changes: summary.pendingChanges,
              images: summary.pendingImages,
              checks: summary.checks,
            })
          : m.batch_notice_scans({ images: summary.pendingImages })
      }
      action={
        <Button
          type="primary"
          size="small"
          render={
            <Link to="/models/$model/changesets" params={{ model: model.id }} />
          }
        >
          {m.batch_notice_open()}
        </Button>
      }
    />
  );
}
