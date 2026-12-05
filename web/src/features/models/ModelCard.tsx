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
  confirmed,
  validation,
  activeTraining,
  records,
  currentVersionId,
  pendingAiImages,
}: ModelOverview) {
  return (
    <SummaryCard
      icon={Network}
      title={modelName(model)}
      description={
        <Flexbox horizontal align="center" gap={6} wrap="wrap">
          <span>
            {formatList(
              model.classes.map((name) => classLabel(name, model.id)),
            )}{" "}
            ·{" "}
            {currentVersionId
              ? identifierLabel(currentVersionId)
              : m.exp_no_version()}
          </span>
          {activeTraining && (
            <Tag size="small">
              {activeTraining === "queued"
                ? m.run_state_queued()
                : m.run_state_training()}
            </Tag>
          )}
          {pendingAiImages > 0 ? (
            <Tag size="small" color="warning">
              {m.model_pending_images({ count: pendingAiImages })}
            </Tag>
          ) : null}
        </Flexbox>
      }
      render={
        <Link
          to="/models/$model"
          params={{ model: model.id }}
          search={pendingAiImages ? { tab: "review" } : {}}
        />
      }
      footer={
        <SummaryCardStats
          items={[
            {
              label: m.exp_linked(),
              value: formatCount(records.experiments),
            },
            {
              label: m.model_versions(),
              value: formatCount(records.versions),
            },
            {
              label: m.corpus_samples(),
              value: `${formatCount(confirmed)} / ${formatCount(records.samples)}`,
            },
            {
              label: m.corpus_validation(),
              value: formatCount(validation),
            },
          ]}
        />
      }
    />
  );
}
