import { X } from "lucide-react";
import type { ReactNode } from "react";

import { m } from "../../paraglide/messages";
import { ActionIcon } from "./ActionIcon";
import { DraggablePanel } from "./DraggablePanel";
import { Drawer } from "./Drawer";
import { useIsCompact } from "./mediaQuery";

const WIDTH = { default: 360, min: 300, max: 600 };

export function SidePanel({
  children,
  dismissible,
  onClose,
  open,
  title,
}: {
  children: ReactNode;
  dismissible?: boolean;
  onClose: () => void;
  open: boolean;
  title: string;
}) {
  const compact = useIsCompact();
  const stack = <div className="ui-side-panel-stack">{children}</div>;

  if (compact) {
    return (
      <Drawer open={open} title={title} width={WIDTH.default} onClose={onClose}>
        {stack}
      </Drawer>
    );
  }
  return (
    <DraggablePanel
      aria-label={title}
      defaultWidth={WIDTH.default}
      expand={open}
      maxWidth={WIDTH.max}
      minWidth={WIDTH.min}
    >
      {dismissible ? (
        <header className="ui-side-panel-header">
          <h2 className="ui-side-panel-title">{title}</h2>
          <ActionIcon
            icon={X}
            size="small"
            title={m.ui_close()}
            onClick={onClose}
          />
        </header>
      ) : null}
      <div className="ui-side-panel-body">{stack}</div>
    </DraggablePanel>
  );
}
