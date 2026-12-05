import { Link } from "@tanstack/react-router";
import { Network } from "lucide-react";

import { identifierLabel } from "../../domain/identifiers/schema";
import type { ModelOverview } from "../../domain/models/read-model";
import { m } from "../../paraglide/messages";
import { Flexbox } from "../../ui/kit/Flex";
import { SummaryCard, SummaryCardStats } from "../../ui/kit/SummaryCard";
import { Tag } from "../../ui/kit/Tag";
import { formatList } from "../../ui/lists";
import { classLabel, modelName } from "../../ui/model-names";
import { formatCount } from "../../ui/numbers";

export function ModelCard({
  model,
  records,
  currentVersionId,
  pendingAiImages,
  activeExperimentsCount,
}: ModelOverview) {
  return (
    <SummaryCard
      icon={Network}
      title={modelName(model)}
      description={
        <Flexbox horizontal align="center" gap={6} wrap="wrap">
          <span>
            {formatList(model.classes.map(classLabel))} ·{" "}
            {currentVersionId
              ? identifierLabel(currentVersionId)
              : m.exp_no_version()}
          </span>
          {pendingAiImages > 0 ? (
            <Tag size="small" color="warning">
              {m.model_pending_images({ count: pendingAiImages })}
            </Tag>
          ) : null}
        </Flexbox>
      }
      render={<Link to="/models/$model" params={{ model: model.id }} />}
      footer={
        <SummaryCardStats
          items={[
            {
              label: m.model_active_experiments(),
              value: formatCount(activeExperimentsCount),
            },
            {
              label: m.model_versions(),
              value: formatCount(records.versions),
            },
            {
              label: m.model_datasets(),
              value: formatCount(records.datasets),
            },
            {
              label: m.training_runs(),
              value: formatCount(records.trainingRuns),
            },
          ]}
        />
      }
    />
  );
}
