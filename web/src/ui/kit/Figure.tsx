import type { ReactNode } from "react";

import { cn } from "./cn";

/**
 * A framed picture with its caption in a strip above it, so the caption never
 * covers the picture nor depends on its pixels to be read. The picture is
 * fitted whole into a height the frame sets from the viewport, so frames side
 * by side line up whatever their pictures' sizes, and a tall picture never
 * pushes what follows off screen.
 */
export function Figure({
  caption,
  children,
  className,
}: {
  caption: ReactNode;
  /** The picture: an `img`, or a `Skeleton` while it loads. */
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
