import type { ElementType, HTMLAttributes, ReactNode } from "react";

import { cn } from "./cn";

const SIZE = {
  xs: "ui-text-xs",
  sm: "ui-text-sm",
  base: "ui-text-base",
  lg: "ui-text-lg",
} as const;

interface TextProps extends HTMLAttributes<HTMLDivElement> {
  as?: ElementType;
  disabled?: boolean;
  ellipsis?: boolean;
  size?: keyof typeof SIZE;
  type?:
    "secondary" | "tertiary" | "quaternary" | "success" | "warning" | "error";
  weight?: "regular" | "medium";
}

export function Text({
  as: Container = "div",
  children,
  className,
  disabled,
  ellipsis,
  size,
  type,
  weight,
  ...rest
}: TextProps): ReactNode {
  return (
    <Container
      {...rest}
      className={cn(
        "ui-text",
        size && SIZE[size],
        ellipsis && "ui-text-ellipsis",
        disabled && "ui-text-disabled",
        className,
      )}
      data-type={type}
      data-weight={weight}
    >
      {children}
    </Container>
  );
}
