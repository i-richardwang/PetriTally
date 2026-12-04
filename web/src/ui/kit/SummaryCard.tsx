import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { ArrowRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { EmptyPlace } from "./Empty";
import { Icon, type IconProps } from "./Icon";
import { IconTile } from "./IconTile";
import { Skeleton } from "./Skeleton";
import { OverflowTooltip } from "./Tooltip";

export function CardGrid({
  "aria-label": ariaLabel,
  children,
  empty,
}: {
  "aria-label": string;
  children: ReactNode;
  empty?: ReactNode;
}) {
  if (empty !== undefined) {
    return <EmptyPlace variant="outlined">{empty}</EmptyPlace>;
  }
  return (
    <ul aria-label={ariaLabel} className="ui-card-grid">
      {children}
    </ul>
  );
}

export function SummaryCard({
  description,
  footer,
  icon,
  render,
  title,
}: {
  description?: ReactNode;
  footer?: ReactNode;
  icon: IconProps["icon"];
  render: ReactElement;
  title: ReactNode;
}) {
  const name = useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(
      { className: "ui-summary-card-name" },
      { children: title },
    ),
    render,
  });
  const arrow = useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(
      { "aria-hidden": true, className: "ui-summary-card-arrow", tabIndex: -1 },
      { children: <Icon icon={ArrowRight} size={16} /> },
    ),
    render,
  });
  return (
    <li className="ui-summary-card">
      <div className="ui-summary-card-identity">
        <IconTile icon={icon} />
        <div className="ui-summary-card-heading">
          {typeof title === "string" ? (
            <OverflowTooltip title={title}>{name}</OverflowTooltip>
          ) : (
            name
          )}
          {description != null ? (
            <span className="ui-summary-card-description">{description}</span>
          ) : null}
        </div>
        {arrow}
      </div>
      {footer != null ? (
        <div className="ui-summary-card-foot">{footer}</div>
      ) : null}
    </li>
  );
}

export function SummaryCardStats({
  items,
}: {
  items: { label: ReactNode; value: ReactNode }[];
}) {
  return (
    <dl className="ui-summary-card-stats">
      {items.map((item, index) => (
        <div className="ui-summary-card-stat" key={index}>
          <dd>{item.value}</dd>
          <dt>{item.label}</dt>
        </div>
      ))}
    </dl>
  );
}

export function CardGridSkeleton({ cards = 2 }: { cards?: number }) {
  return (
    <div aria-hidden className="ui-card-grid">
      {Array.from({ length: cards }, (_, index) => (
        <div className="ui-summary-card" key={index}>
          <div className="ui-summary-card-identity">
            <Skeleton className="ui-summary-card-skeleton-tile" />
            <div className="ui-summary-card-heading">
              <Skeleton.Text size="lg" width="10em" />
              <Skeleton.Text size="xs" width="14em" />
            </div>
          </div>
          <Skeleton.Text width="12em" />
        </div>
      ))}
    </div>
  );
}
