import { type ReactNode, useState } from "react";

import { Modal, type ModalWidth } from "./kit/Modal";

type FooterProps =
  | {
      formId: string;
      okText: ReactNode;
      danger?: boolean;
      okDisabled?: boolean;
    }
  | {
      formId?: undefined;
      okText?: undefined;
      danger?: undefined;
      okDisabled?: undefined;
    };

export function FormDialog({
  open,
  onClose,
  title,
  busy,
  width,
  afterClose,
  children,
  ...footer
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  busy: boolean;
  width?: ModalWidth;
  afterClose?: () => void;
  children: ReactNode;
} & FooterProps) {
  const dialog = { open, onClose, title, busy, width, afterClose, children };
  return footer.formId === undefined ? (
    <Modal {...dialog} footer={null} />
  ) : (
    <Modal {...dialog} {...footer} />
  );
}

/** Keeps dialog state mounted until `afterClose` runs after the exit animation, resetting state on next open. */
export function DialogSession({
  open,
  children,
}: {
  open: boolean;
  children: (afterClose: () => void) => ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted ? children(() => setMounted(false)) : null;
}
