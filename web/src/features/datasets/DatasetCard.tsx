import { Link } from "@tanstack/react-router";
import { Images } from "lucide-react";

import type { DatasetOverview } from "../../domain/datasets/read-model";
import { m } from "../../paraglide/messages";
import { SummaryCard, SummaryCardStats } from "../../ui/kit/SummaryCard";
import { formatCount } from "../../ui/numbers";

export function DatasetCard({
  dataset,
  imageCount,
  reviewedCount,
}: DatasetOverview) {
  return (
    <SummaryCard
      icon={Images}
      title={dataset.name}
      render={<Link to="/datasets/$dataset" params={{ dataset: dataset.id }} />}
      footer={
        <SummaryCardStats
          items={[
            { label: m.dataset_images(), value: formatCount(imageCount) },
            {
              label: m.dataset_hero_reviewed(),
              value: formatCount(reviewedCount),
            },
          ]}
        />
      }
    />
  );
}
