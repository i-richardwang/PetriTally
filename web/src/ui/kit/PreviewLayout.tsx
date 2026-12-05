import { type ReactNode, useRef } from "react";

import { AppShellFlush, AppShellPane } from "./AppShell";
import { SidePanel } from "./SidePanel";

export interface Preview {
  title: string;
  content: ReactNode;
  onClose: () => void;
}

export function PreviewLayout({
  children,
  preview,
}: {
  children: ReactNode;
  preview: Preview | null;
}) {
  // Retain the last preview while the panel animates out.
  const shown = useRef(preview);
  if (preview) shown.current = preview;
  const held = preview ?? shown.current;

  return (
    <AppShellFlush>
      <AppShellPane>{children}</AppShellPane>
      {held ? (
        <SidePanel
          dismissible
          open={preview !== null}
          title={held.title}
          onClose={() => preview?.onClose()}
        >
          {held.content}
        </SidePanel>
      ) : null}
    </AppShellFlush>
  );
}

export function PreviewMedia({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="ui-preview-media">
      <img alt={alt} decoding="async" key={src} loading="lazy" src={src} />
    </div>
  );
}

export function PreviewThumb({ src, alt }: { src: string; alt: string }) {
  return (
    <span className="ui-preview-thumb">
      <img alt={alt} decoding="async" loading="lazy" src={src} />
    </span>
  );
}
