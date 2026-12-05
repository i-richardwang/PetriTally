import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { AnimatePresence, type MotionProps, motion } from "motion/react";
import type { ReactNode } from "react";

import { m } from "../../paraglide/messages";
import { cn } from "./cn";
import {
  DialogPresenceBackdrop,
  DialogPresenceRoot,
  useDialogPresence,
} from "./dialogPresence";
import { defaultPortalContainer } from "./floating";
import { panelTransition } from "./motionToken";

type DrawerPlacement = "left" | "right";

const POPUP_PLACEMENT = {
  left: "ui-drawer-popup-left",
  right: "ui-drawer-popup-right",
} satisfies Record<DrawerPlacement, string>;

const PANEL_PLACEMENT = {
  left: "ui-drawer-panel-left",
  right: "ui-drawer-panel-right",
} satisfies Record<DrawerPlacement, string>;

const offscreen: Record<DrawerPlacement, { x: string }> = {
  left: { x: "-100%" },
  right: { x: "100%" },
};

const drawerMotionConfig = (placement: DrawerPlacement): MotionProps => ({
  animate: { x: 0 },
  exit: {
    ...offscreen[placement],
    transition: panelTransition("drawer", "exit"),
  },
  initial: offscreen[placement],
  transition: panelTransition("drawer", "enter"),
});

function DrawerPopup({
  "aria-label": ariaLabel,
  children,
  placement,
  width,
  previewing,
}: {
  "aria-label"?: string;
  children: ReactNode;
  placement: DrawerPlacement;
  width: number;
  previewing: boolean;
}) {
  const { onExitComplete, open } = useDialogPresence();

  return (
    <Dialog.Popup
      aria-label={ariaLabel}
      className={cn(
        "ui-drawer-popup",
        POPUP_PLACEMENT[placement],
        previewing && "ui-drawer-preview",
      )}
      style={{ width }}
    >
      <AnimatePresence onExitComplete={onExitComplete}>
        {open ? (
          <motion.div
            {...drawerMotionConfig(placement)}
            className={cn("ui-drawer-panel", PANEL_PLACEMENT[placement])}
            key="drawer-popup-panel"
          >
            {children}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </Dialog.Popup>
  );
}

type DrawerProps = {
  children: ReactNode;
  onClose: () => void;
  open: boolean;
  placement?: DrawerPlacement;
  previewing?: boolean;
  width: number;
} & (
  | {
      "aria-label": string;
      noHeader: true;
      title?: never;
    }
  | {
      "aria-label"?: never;
      noHeader?: false;
      title: ReactNode;
    }
);

export function Drawer({
  "aria-label": ariaLabel,
  open,
  placement = "right",
  previewing = false,
  width,
  title,
  noHeader,
  onClose,
  children,
}: DrawerProps) {
  const closeNode = (
    <div
      className={cn("ui-drawer-close", noHeader && "ui-drawer-close-floating")}
    >
      <Dialog.Close
        aria-label={m.ui_close()}
        className="ui-drawer-close-button"
      >
        <X size={16} />
      </Dialog.Close>
    </div>
  );

  return (
    <DialogPresenceRoot
      onOpenChange={(nextOpen) => {
        if (open && !nextOpen) onClose();
      }}
      open={open}
    >
      <Dialog.Portal container={defaultPortalContainer()}>
        <DialogPresenceBackdrop
          className={cn(
            "ui-drawer-backdrop",
            previewing && "ui-drawer-backdrop-preview",
          )}
        />
        <DrawerPopup
          previewing={previewing}
          aria-label={ariaLabel}
          placement={placement}
          width={width}
        >
          {noHeader ? (
            closeNode
          ) : (
            <div className="ui-drawer-header">
              <Dialog.Title className="ui-drawer-title">{title}</Dialog.Title>
              {closeNode}
            </div>
          )}
          <div className="ui-drawer-content">
            <div className="ui-drawer-body-content">{children}</div>
          </div>
        </DrawerPopup>
      </Dialog.Portal>
    </DialogPresenceRoot>
  );
}
