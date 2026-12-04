import type { ReactNode } from "react";

import { cn } from "./cn";
import { Skeleton } from "./Skeleton";

export function Descriptions({
  children,
  justified,
}: {
  children: ReactNode;
  justified?: boolean;
}) {
  return (
    <dl
      className={cn(
        "ui-descriptions",
        justified && "ui-descriptions-justified",
      )}
    >
      {children}
    </dl>
  );
}

export function DescriptionsItem({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="ui-descriptions-label">{label}</dt>
      <dd className="ui-descriptions-value">{children}</dd>
    </>
  );
}

const VALUE_WIDTHS = ["8em", "5em", "11em"] as const;

export function DescriptionsSkeleton({
  justified,
  rows,
}: {
  justified?: boolean;
  rows: number;
}) {
  return (
    <div aria-hidden>
      <Descriptions justified={justified}>
        {Array.from({ length: rows }, (_, index) => (
          <DescriptionsItem key={index} label={<Skeleton.Inline width="4em" />}>
            <Skeleton.Inline
              width={
                justified ? "2em" : VALUE_WIDTHS[index % VALUE_WIDTHS.length]!
              }
            />
          </DescriptionsItem>
        ))}
      </Descriptions>
    </div>
  );
}
