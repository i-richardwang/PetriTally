import { type NavigateOptions, useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { loadPicture, previewSrc } from "../viewport/picture";

/** Preloads route data and preview images before navigating so stepping avoids blank frames. */
export function useStep(
  picturesOf: (loaderData: unknown) => readonly string[],
) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const warm = useCallback(
    async (target: NavigateOptions) => {
      const matches = await router.preloadRoute(target);
      const digests = picturesOf(matches?.at(-1)?.loaderData);
      await Promise.all(
        digests.map((digest) => loadPicture(previewSrc(digest)).ready),
      );
    },
    [router, picturesOf],
  );

  const step = useCallback(
    async (target: NavigateOptions) => {
      setPending(true);
      try {
        await warm(target);
      } finally {
        // Clear pending before navigation so the next route does not mount in a pending state.
        setPending(false);
      }
      await router.navigate(target);
    },
    [router, warm],
  );

  return { pending, step, warm };
}
