import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { m } from "../../paraglide/messages";
import { Button } from "../../ui/kit/Button";
import type { ImageWorkbenchContext } from "./types";

/**
 * What an image page adds to its workbench when an AI annotation batch's
 * review opened the image to be fine-tuned whole (`fromBatch`): a top-bar way
 * back to the batch's change list, and the batch, so the page does not
 * announce it again. Nothing when no review opened the image.
 */
export function returnToReview(
  model: string,
  batch: string | undefined,
): Pick<ImageWorkbenchContext, "actions" | "batchId"> {
  if (!batch) return {};
  return {
    actions: (
      <Button
        type="text"
        icon={ArrowLeft}
        render={
          <Link
            to="/models/$model/changesets/$batch"
            params={{ model, batch }}
            search={{ view: "changes" }}
          />
        }
      >
        {m.batch_return_review()}
      </Button>
    ),
    batchId: batch,
  };
}
