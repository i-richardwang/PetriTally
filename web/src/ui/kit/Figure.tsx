import type { ReactNode } from "react";

import { cn } from "./cn";

export function Figure({
  caption,
  children,
  className,
}: {
  caption: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure className={cn("ui-figure", className)}>
      <figcaption className="ui-figure-caption">{caption}</figcaption>
      <div className="ui-figure-media">{children}</div>
    </figure>
  );
}
