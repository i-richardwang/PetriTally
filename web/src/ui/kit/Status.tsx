import type { LucideIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";

import { cn } from "./cn";
import { Icon } from "./Icon";
import { Tooltip } from "./Tooltip";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "error";

// Increments on tone changes so the mark remounts and plays the pop animation after initial mount.
function useToneChanges(tone: StatusTone): number {
  const [seen, setSeen] = useState({ changes: 0, tone });
  if (seen.tone !== tone) setSeen({ changes: seen.changes + 1, tone });
  return seen.changes;
}

const TONE = {
  neutral: "ui-status-neutral",
  info: "ui-status-info",
  success: "ui-status-success",
  warning: "ui-status-warning",
  error: "ui-status-error",
} satisfies Record<StatusTone, string>;

export interface StatusProps extends ComponentProps<"span"> {
  icon?: LucideIcon;
  spin?: boolean;
  tone: StatusTone;
}

export function Status({
  children,
  className,
  icon,
  spin,
  tone,
  ...props
}: StatusProps) {
  const changes = useToneChanges(tone);
  return (
    <span {...props} className={cn("ui-status", TONE[tone], className)}>
      <span
        className="ui-status-mark"
        data-changed={changes > 0 || undefined}
        key={changes}
      >
        {icon ? (
          <Icon icon={icon} size={12} spin={spin} />
        ) : (
          <span aria-hidden className="ui-status-dot" />
        )}
      </span>
      {children}
    </span>
  );
}

const DOT_TONE = {
  neutral: "ui-status-dot-neutral",
  info: "ui-status-dot-info",
  success: "ui-status-dot-success",
  warning: "ui-status-dot-warning",
  error: "ui-status-dot-error",
} satisfies Record<StatusTone, string>;

export function StatusDot({
  label,
  tone,
}: {
  label: string;
  tone: StatusTone;
}) {
  const changes = useToneChanges(tone);
  return (
    <Tooltip title={label}>
      <span
        className={cn("ui-status-dot-mark", DOT_TONE[tone])}
        data-changed={changes > 0 || undefined}
        key={changes}
        role="img"
        aria-label={label}
      />
    </Tooltip>
  );
}
