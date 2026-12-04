import { Toolbar as ToolbarPrimitive } from "@base-ui/react/toolbar";

import { cn } from "./cn";
import { Center } from "./Flex";
import { TooltipGroup } from "./Tooltip";

interface ToolbarProps extends Omit<
  ToolbarPrimitive.Root.Props,
  "className" | "orientation" | "disabled"
> {
  className?: string;
}

export function Toolbar({ children, className, ...props }: ToolbarProps) {
  return (
    <ToolbarPrimitive.Root
      className={cn("ui-toolbar", className)}
      orientation="horizontal"
      render={<Center horizontal padding={2} />}
      {...props}
    >
      <TooltipGroup>{children}</TooltipGroup>
    </ToolbarPrimitive.Root>
  );
}

export const ToolbarButton: typeof ToolbarPrimitive.Button =
  ToolbarPrimitive.Button;

export function ToolbarSeparator(
  props: Omit<ToolbarPrimitive.Separator.Props, "className">,
) {
  return (
    <ToolbarPrimitive.Separator className="ui-toolbar-separator" {...props} />
  );
}
