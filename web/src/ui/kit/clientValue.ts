import { useSyncExternalStore } from "react";

const subscribeNothing = () => () => {};

/** Reads a session-constant client value, returning serverValue during SSR and hydration. */
export function useClientValue<T>(read: () => T, serverValue: T): T {
  return useSyncExternalStore(subscribeNothing, read, () => serverValue);
}
