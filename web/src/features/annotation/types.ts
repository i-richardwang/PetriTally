import type { ReactNode } from "react";

export interface ImageWorkbenchContext {
  menu?: ReactNode;
  steps?: ReactNode;
  alert?: ReactNode;
  counted?: readonly string[];
  sections?: ReactNode;
  facts?: ReactNode;
  confirmLabel?: string;
  actions?: ReactNode;
  onConfirmed?: () => unknown;
  /** Batch currently under review; suppresses its duplicate calibration alert. */
  batchId?: string;
}
