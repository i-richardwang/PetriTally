import type { ReactNode } from "react";

export interface ImageWorkbenchContext {
  menu?: ReactNode;
  steps?: ReactNode;
  alert?: ReactNode;
  counted?: readonly string[];
  sections?: ReactNode;
  facts?: ReactNode;
  actions?: ReactNode;
  queue?: boolean;
}
