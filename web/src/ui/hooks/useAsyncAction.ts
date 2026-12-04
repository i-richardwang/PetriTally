import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { errorMessage } from "../errors";
import { toast } from "../kit/Toast";

type ActionResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function runAction<T>(
  work: () => Promise<T>,
  failure: string,
): Promise<ActionResult<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    toast.error({ title: failure, description: errorMessage(error) });
    return { ok: false, error };
  }
}

export interface ActionSuccess<T> {
  /** Runs after work succeeds and before route invalidation, while busy is still true. */
  onSuccess?: (value: T) => void | Promise<void>;
  invalidate?: false;
}

export function useAsyncAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T>(
      work: () => Promise<T>,
      failure: string,
      options: ActionSuccess<T> = {},
    ) => {
      setBusy(true);
      try {
        return await runAction(async () => {
          const value = await work();
          await options.onSuccess?.(value);
          if (options.invalidate !== false) await router.invalidate();
          return value;
        }, failure);
      } finally {
        setBusy(false);
      }
    },
    [router],
  );
  return { busy, run };
}

export type AsyncAction = ReturnType<typeof useAsyncAction>;
