import type { ReactNode } from "react";

export function LogoTile({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="ui-logo-tile">
      {children}
    </span>
  );
}
