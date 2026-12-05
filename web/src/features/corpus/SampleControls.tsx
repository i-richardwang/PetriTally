import { Lock } from "lucide-react";

import type { SampleOverview } from "../../domain/corpus/read-model";
import type { ModelTag } from "../../domain/corpus/schema";
import {
  attachTagAction,
  detachTagAction,
  setSampleSplitAction,
} from "../../functions/corpus";
import { m } from "../../paraglide/messages";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { Flexbox } from "../../ui/kit/Flex";
import { Icon } from "../../ui/kit/Icon";
import { Select } from "../../ui/kit/Select";
import { Tag } from "../../ui/kit/Tag";
import { Tooltip } from "../../ui/kit/Tooltip";
import { splitLabel } from "./labels";

export function SplitControl({
  model,
  sample,
}: {
  model: string;
  sample: Pick<SampleOverview, "digest" | "split" | "splitLocked">;
}) {
  const { busy, run } = useAsyncAction();
  if (sample.splitLocked) {
    return (
      <Tooltip title={m.corpus_split_locked()}>
        <Tag size="small">
          <Icon icon={Lock} size={12} />
          {splitLabel(sample.split ?? "train")}
        </Tag>
      </Tooltip>
    );
  }
  return (
    <Select
      aria-label={m.image_split()}
      size="small"
      popupWidth="content"
      disabled={busy}
      value={sample.split ?? ""}
      options={[
        { value: "", label: m.corpus_unassigned(), disabled: true },
        ...(["train", "val"] as const).map((value) => ({
          value,
          label: splitLabel(value),
        })),
      ]}
      onChange={(split) => {
        if (split === "train" || split === "val")
          void run(
            () =>
              setSampleSplitAction({
                data: { model, digest: sample.digest, split },
              }),
            m.corpus_update_failed(),
          );
      }}
    />
  );
}

export function SampleTags({
  model,
  sample,
  tags,
}: {
  model: string;
  sample: Pick<SampleOverview, "digest" | "tags">;
  tags: ModelTag[];
}) {
  const { busy, run } = useAsyncAction();
  const active = tags.filter((t) => sample.tags.includes(t.id));
  if (!tags.length) return null;
  return (
    <Flexbox horizontal align="center" gap={4} wrap="wrap">
      <Select
        aria-label={m.corpus_tags()}
        size="small"
        popupWidth="content"
        disabled={busy}
        value=""
        options={[
          {
            value: "",
            label: active.map((t) => t.name).join(", ") || m.corpus_no_tag(),
            disabled: true,
          },
          ...tags.map((t) => ({
            value: t.id,
            label: sample.tags.includes(t.id) ? `✓ ${t.name}` : t.name,
          })),
        ]}
        onChange={(tag) =>
          void run(
            () =>
              (sample.tags.includes(tag) ? detachTagAction : attachTagAction)({
                data: { model, tag, digests: [sample.digest] },
              }),
            m.corpus_update_failed(),
          )
        }
      />
    </Flexbox>
  );
}
