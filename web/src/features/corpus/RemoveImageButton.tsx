import { Trash2 } from "lucide-react";

import { removeModelSamplesAction } from "../../functions/corpus";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { ActionIcon } from "../../ui/kit/ActionIcon";
import { toast } from "../../ui/kit/Toast";

export function RemoveImageButton({
  model,
  image,
}: {
  model: string;
  image: { digest: string; filename: string };
}) {
  const confirmDestructive = useConfirmDestructive();

  return (
    <ActionIcon
      icon={Trash2}
      size="small"
      title={m.remove_action()}
      onClick={() =>
        confirmDestructive({
          title: m.corpus_remove_title({
            file: image.filename,
            dataset: model,
          }),
          confirmLabel: m.remove_action(),
          failure: m.corpus_image_not_removed(),
          onConfirm: async () => {
            await removeModelSamplesAction({
              data: { model, digests: [image.digest] },
            });
          },
          onSuccess: () => {
            toast.success(
              m.corpus_image_removed({
                file: image.filename,
                dataset: model,
              }),
            );
          },
        })
      }
    />
  );
}
