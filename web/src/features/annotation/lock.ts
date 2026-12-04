import { useSyncExternalStore } from "react";

// Keep an explicit user choice across image navigations.
let locked: boolean | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function setEditLocked(next: boolean) {
  if (next === locked) return;
  locked = next;
  for (const listener of listeners) listener();
}

export function useEditLocked(defaultLocked: boolean): boolean {
  return useSyncExternalStore(
    subscribe,
    () => locked ?? defaultLocked,
    () => defaultLocked,
  );
}
