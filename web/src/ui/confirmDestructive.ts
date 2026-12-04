import { type ReactNode, useCallback } from "react";

import { type ActionSuccess, useAsyncAction } from "./hooks/useAsyncAction";
import { confirmModal } from "./kit/Modal";

export function useConfirmDestructive() {
  const { run } = useAsyncAction();
  return useCallback(
    function confirmDestructive({
      title,
      content,
      confirmLabel,
      failure,
      onConfirm,
      onCancel,
      onSuccess,
      invalidate,
    }: {
      title: string;
      content?: ReactNode;
      confirmLabel: string;
      failure: string;
      onConfirm: () => void | Promise<void>;
      onCancel?: () => void;
    } & ActionSuccess<void>): () => void {
      return confirmModal({
        title,
        content,
        okText: confirmLabel,
        danger: true,
        onOk: async () => {
          const result = await run(
            async () => {
              await onConfirm();
            },
            failure,
            { onSuccess, invalidate },
          );
          // Re-throw so the confirmation modal stays open for retry on failure.
          if (!result.ok) throw result.error;
        },
        onCancel,
      });
    },
    [run],
  );
}
