import type { ReactNode } from "react";

export function SectionHeader({
  extra,
  level = 2,
  size = "default",
  title,
}: {
  extra?: ReactNode;
  level?: 2 | 3;
  size?: "default" | "compact";
  title: ReactNode;
}) {
  const Heading = level === 3 ? "h3" : "h2";
  return (
    <header className="ui-section-header" data-size={size}>
      <div className="ui-section-header-copy">
        <Heading className="ui-section-header-title">{title}</Heading>
      </div>
      {extra != null ? (
        <div className="ui-section-header-extra">{extra}</div>
      ) : null}
    </header>
  );
}
