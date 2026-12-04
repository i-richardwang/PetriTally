import { Progress as BaseProgress } from "@base-ui/react/progress";
import type { ReactNode } from "react";

import { cn } from "./cn";

export function Progress({
  value,
  max,
  className,
  size = "middle",
  "aria-label": label,
}: {
  value: number;
  max: number;
  className?: string;
  size?: "small" | "middle";
  "aria-label": string;
}) {
  return (
    <BaseProgress.Root
      aria-label={label}
      className={cn(size === "small" && "ui-progress-small", className)}
      max={max}
      value={value}
    >
      <BaseProgress.Track className="ui-progress-track">
        <BaseProgress.Indicator className="ui-progress-indicator" />
      </BaseProgress.Track>
    </BaseProgress.Root>
  );
}

export function ProgressMeter({
  count,
  label,
  max,
  value,
}: {
  count: ReactNode;
  label: string;
  max: number;
  value: number;
}) {
  return (
    <div className="ui-progress-meter" role="status">
      <div className="ui-progress-meter-line">
        <span>{label}</span>
        <span className="ui-progress-meter-count">{count}</span>
      </div>
      <Progress aria-label={label} size="small" value={value} max={max} />
    </div>
  );
}
