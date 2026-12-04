import { useEffect, useEffectEvent, useState } from "react";

const KEY_OWNERS =
  "[role='listbox'], [role='menu'], [role='dialog'], [role='alertdialog']";

export function isOwnedKey(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable ||
      target.closest(KEY_OWNERS) !== null)
  );
}

// Interactive controls that handle Enter and arrow keys natively while focused.
const KEY_HANDLERS = "button, a[href], input, select, textarea, [role]";

export function useWorkbenchKeys(
  bindings: Partial<Record<WorkbenchKey, () => unknown>>,
) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
      return;
    }
    if (
      event.target instanceof HTMLElement &&
      event.target.closest(KEY_HANDLERS)
    ) {
      return;
    }
    const action = bindings[event.key as WorkbenchKey];
    if (!action) return;
    event.preventDefault();
    action();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}

// Always suppress the browser Save dialog on Mod+S, even when there is nothing to save.
export function useSaveKey(save: (() => unknown) | undefined) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
      return;
    }
    if (event.key.toLowerCase() !== "s" || isOwnedKey(event.target)) return;
    event.preventDefault();
    if (!event.repeat) save?.();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}

// Suppress focused-control defaults for review shortcuts even when no handler is bound.
const REVIEW_KEYS = new Set(["Enter", "Backspace", "ArrowUp", "ArrowDown"]);

// Intercepts review shortcuts even when a button has focus (unlike useWorkbenchKeys) to prevent double triggers.
export function useReviewKeys(handlers: {
  accept?: () => unknown;
  reject?: () => unknown;
  previous?: () => unknown;
  next?: () => unknown;
  open?: () => unknown;
  reclassify?: (index: number) => unknown;
  space?: (down: boolean) => unknown;
}) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (isOwnedKey(event.target)) return;
    const key = event.key;
    if (key === " ") {
      if (!handlers.space) return;
      event.preventDefault();
      if (!event.repeat) handlers.space(true);
      return;
    }
    if (event.repeat && key !== "ArrowUp" && key !== "ArrowDown") return;
    let action: (() => unknown) | undefined;
    if (key === "Enter") action = handlers.accept;
    else if (key === "Backspace") action = handlers.reject;
    else if (key === "ArrowUp") action = handlers.previous;
    else if (key === "ArrowDown") action = handlers.next;
    else if (key.toLowerCase() === "o") action = handlers.open;
    else if (/^[1-9]$/.test(key) && handlers.reclassify) {
      const index = Number(key) - 1;
      action = () => handlers.reclassify?.(index);
    }
    if (action || REVIEW_KEYS.has(key)) event.preventDefault();
    action?.();
  });
  const onKeyUp = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== " " || !handlers.space) return;
    if (!isOwnedKey(event.target)) event.preventDefault();
    handlers.space(false);
  });
  const onBlur = useEffectEvent(() => handlers.space?.(false));
  useEffect(() => {
    const down = (event: KeyboardEvent) => onKeyDown(event);
    const up = (event: KeyboardEvent) => onKeyUp(event);
    const blur = () => onBlur();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
}

export const PEEK_KEY = "h";

export function usePeekKey(): boolean {
  const [peeking, setPeeking] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key.toLowerCase() !== PEEK_KEY || isOwnedKey(event.target)) {
        return;
      }
      event.preventDefault();
      setPeeking(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === PEEK_KEY) setPeeking(false);
    };
    const release = () => setPeeking(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
    };
  }, []);
  return peeking;
}

type WorkbenchKey =
  "Enter" | "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "c";
