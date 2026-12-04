import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { m } from "../../paraglide/messages";
import { Button } from "../../ui/kit/Button";
import type { ImageWorkbenchContext } from "./types";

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
