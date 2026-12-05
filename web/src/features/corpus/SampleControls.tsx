import { Lock } from "lucide-react";

import type { SampleOverview } from "../../domain/corpus/read-model";
import type { ModelTag } from "../../domain/corpus/schema";
import { attachTag, detachTag, setSampleSplit } from "../../functions/corpus";
import { m } from "../../paraglide/messages";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { Button } from "../../ui/kit/Button";
import { DropdownMenu } from "../../ui/kit/DropdownMenu";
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
          {splitLabel(sample.split)}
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
      value={sample.split}
      options={[
        ...(["train", "val"] as const).map((value) => ({
          value,
          label: splitLabel(value),
        })),
      ]}
      onChange={(split) => {
        if (split === "train" || split === "val")
          void run(
            () =>
              setSampleSplit({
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
    <DropdownMenu
      items={tags.map((tag) => ({
        type: "checkbox",
        key: tag.id,
        label: tag.name,
        checked: sample.tags.includes(tag.id),
        disabled: busy,
        onChange: (checked) =>
          void run(
            () =>
              (checked ? attachTag : detachTag)({
                data: { model, tag: tag.id, digests: [sample.digest] },
              }),
            m.corpus_update_failed(),
          ),
      }))}
    >
      <Button
        size="small"
        type="text"
        aria-label={m.item_actions({ name: m.corpus_tags() })}
      >
        {active.map((tag) => tag.name).join(", ") || m.corpus_no_tag()}
      </Button>
    </DropdownMenu>
  );
}
