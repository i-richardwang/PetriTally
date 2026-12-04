import type { DatasetImageOverview } from "../../domain/datasets/read-model";
import { m } from "../../paraglide/messages";
import { Absent } from "../../ui/Absent";
import { QualityTags } from "../../ui/detection-quality";
import { Flexbox } from "../../ui/kit/Flex";
import { Status } from "../../ui/kit/Status";
import { Tag } from "../../ui/kit/Tag";
import { Text } from "../../ui/kit/Text";
import { formatCount } from "../../ui/numbers";
import { UnclearTag } from "../images/unclear";
import {
  datasetImageStateLabel,
  datasetImageStateTone,
  qualityWarningLabels,
} from "./labels";

export function ImageStatus({ image }: { image: DatasetImageOverview }) {
  const { state } = image;
  return (
    <Flexbox horizontal align="center" gap={6} wrap="wrap">
      <Status tone={datasetImageStateTone(state)}>
        {datasetImageStateLabel(state)}
      </Status>
      {image.hasPendingAi ? (
        <Tag size="small" color="warning">
          {image.pendingAiInitial
            ? m.ai_initial_tag()
            : image.pendingAiCount > 0
              ? m.ai_pending_tag_count({ count: image.pendingAiCount })
              : m.ai_suggestions_label()}
        </Tag>
      ) : null}
    </Flexbox>
  );
}

export function hasQualityNotes(image: DatasetImageOverview): boolean {
  return (
    (image.quality !== null && image.quality.status !== "ok") || image.unclear
  );
}

export function ImageQuality({ image }: { image: DatasetImageOverview }) {
  if (!hasQualityNotes(image)) return <Absent />;
  return (
    <Flexbox horizontal gap={4} wrap="wrap">
      {image.unclear ? <UnclearTag /> : null}
      {image.quality && image.quality.status !== "ok" ? (
        <QualityTags labels={qualityWarningLabels(image.quality)} />
      ) : null}
    </Flexbox>
  );
}

export function BoxCount({ image }: { image: DatasetImageOverview }) {
  if (image.state === "reviewed" && image.reviewCount !== null)
    return <>{formatCount(image.reviewCount)}</>;
  const unreviewed = image.draftCount ?? image.detectionCount;
  return unreviewed === null ? (
    <Absent />
  ) : (
    <Text as="span" type="tertiary">
      {formatCount(unreviewed)}
    </Text>
  );
}
