import { useState } from "react";

export type ShownDialog<Values> = {
  [Key in keyof Values]: { key: Key; value: Values[Key] };
}[keyof Values];

/** Manages keyed dialog state, retaining `last` after `close()` so exit animations keep their content. */
export function useDialog<Values extends Record<string, unknown>>() {
  const [shown, setShown] = useState<{
    open: boolean;
    last: ShownDialog<Values> | null;
  }>({ open: false, last: null });
  return {
    last: shown.last,
    open: shown.open,
    show: <Key extends keyof Values>(key: Key, value: Values[Key]) =>
      setShown({ open: true, last: { key, value } as ShownDialog<Values> }),
    close: () => setShown((previous) => ({ ...previous, open: false })),
  };
}
