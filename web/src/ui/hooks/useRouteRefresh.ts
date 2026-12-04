import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";

/** Polls route invalidation while visible; skips ticks during active loads to avoid restarting them. */
export function useRouteRefresh(intervalMs: number, enabled = true): void {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (document.visibilityState !== "visible" || router.state.isLoading) {
        return;
      }
      void router.invalidate();
    };
    const timer = window.setInterval(refresh, intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, intervalMs, router]);
}

/** Polls `probe` while visible and invalidates only when its result differs from `current`. */
export function useRefreshOnChange<T extends string | number | boolean | null>(
  probe: () => Promise<T>,
  current: T,
  intervalMs: number,
  enabled = true,
): void {
  const router = useRouter();
  const asking = useRef(false);
  // Compare against the latest `current` value when the probe resolves.
  const changed = useEffectEvent((answer: T) => answer !== current);
  const ask = useEffectEvent(async () => {
    if (
      asking.current ||
      document.visibilityState !== "visible" ||
      router.state.isLoading
    ) {
      return;
    }
    asking.current = true;
    let answer: T;
    try {
      answer = await probe();
    } catch {
      return;
    } finally {
      asking.current = false;
    }
    if (changed(answer) && !router.state.isLoading) {
      void router.invalidate();
    }
  });
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => void ask(), intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, intervalMs]);
}

const RETURN_INTERVAL_MS = 5 * 60 * 1000;

export function useRefreshOnReturn(): void {
  const router = useRouter();
  useEffect(() => {
    let leftAt: number | null = null;
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        leftAt = Date.now();
        return;
      }
      if (leftAt !== null && Date.now() - leftAt >= RETURN_INTERVAL_MS) {
        void router.invalidate();
      }
      leftAt = null;
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [router]);
}
