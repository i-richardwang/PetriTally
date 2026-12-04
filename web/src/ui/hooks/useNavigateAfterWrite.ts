import { type NavigateOptions, useRouter } from "@tanstack/react-router";
import { useCallback } from "react";

/** Navigates after a mutation and invalidates non-entered matches (e.g. persistent layout loaders and cached routes). */
export function useNavigateAfterWrite() {
  const router = useRouter();
  return useCallback(
    async (target: NavigateOptions) => {
      await router.navigate(target);
      await router.invalidate({ filter: (match) => match.cause !== "enter" });
    },
    [router],
  );
}
