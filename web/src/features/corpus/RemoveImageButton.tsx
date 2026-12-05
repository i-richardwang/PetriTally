import { Trash2 } from "lucide-react";

import type { Model } from "../../domain/models/schema";
import { removeModelSamplesAction } from "../../functions/corpus";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { ActionIcon } from "../../ui/kit/ActionIcon";
import { toast } from "../../ui/kit/Toast";
import { modelName } from "../../ui/model-names";

type Sample = { digest: string; filename: string };

export function useRemoveSample(model: Model) {
  const confirm = useConfirmDestructive();
  return (image: Sample, onRemoved?: () => void) => {
    const description = { file: image.filename, model: modelName(model) };
    confirm({
      title: m.corpus_remove_title(description),
      confirmLabel: m.remove_action(),
      failure: m.corpus_image_not_removed(),
      invalidate: onRemoved ? false : undefined,
      onConfirm: async () => {
        await removeModelSamplesAction({
          data: { model: model.id, digests: [image.digest] },
        });
      },
      onSuccess: () => {
        toast.success(m.corpus_image_removed(description));
        onRemoved?.();
      },
    });
  };
}
export function RemoveImageButton({
  model,
  image,
}: {
  model: Model;
  image: Sample;
}) {
  const remove = useRemoveSample(model);
  return (
    <ActionIcon
      icon={Trash2}
      size="small"
      title={m.remove_action()}
      onClick={() => remove(image)}
    />
  );
}
