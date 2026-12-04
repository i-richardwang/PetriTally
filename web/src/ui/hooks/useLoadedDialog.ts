import { useAsyncAction } from "./useAsyncAction";
import { useDialog } from "./useDialog";

export function useLoadedDialog<Reads extends Record<string, unknown>>() {
  const action = useAsyncAction();
  const { show, ...dialog } = useDialog<Reads>();
  return {
    ...dialog,
    loading: action.busy,
    show: <Key extends keyof Reads>(
      key: Key,
      load: () => Promise<Reads[Key]>,
      failure: string,
    ) =>
      void action.run(load, failure, {
        invalidate: false,
        onSuccess: (value) => show(key, value),
      }),
  };
}
