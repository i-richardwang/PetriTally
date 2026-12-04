import { useSyncExternalStore } from "react";

// Module-level edit lock: starts locked on page load and persists across image navigations.
let locked = true;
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

export function useEditLocked(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => locked,
    () => true,
  );
}
