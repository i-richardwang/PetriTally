import { mergeProps } from "@base-ui/react/merge-props";
import { cloneElement, type ReactElement, type Ref } from "react";

import { isNativeButtonElement } from "./nativeButton";
import { mergeRefs } from "./refs";

/** Always pass document.body explicitly so Base UI does not nest portals inside outer popups and stacking follows open order. */
export const defaultPortalContainer = (): HTMLElement | undefined =>
  typeof document === "undefined" ? undefined : document.body;

type TriggerChildProps = Record<string, unknown> & { ref?: Ref<never> };

/** Merges Base UI trigger props/ref into the child, forwarding `type="button"` only to native `<button>` elements so component `type` props are not overwritten. */
export function triggerRender(children: ReactElement) {
  const child = children as ReactElement<TriggerChildProps>;
  return (props: object) => {
    const { ref, type, ...rest } = props as TriggerChildProps & {
      type?: string;
    };
    const own = isNativeButtonElement(child) ? { ...rest, type } : rest;
    return cloneElement(child, {
      ...(mergeProps(child.props, own) as TriggerChildProps),
      ref: mergeRefs([child.props.ref, ref]),
    });
  };
}
