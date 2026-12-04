import { Circle } from "lucide-react";

import { Icon } from "./Icon";

const CHART_COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
  "var(--color-chart-6)",
  "var(--color-chart-7)",
  "var(--color-chart-8)",
];

export function chartColor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length]!;
}

export function Legend({
  categories,
  labels,
}: {
  categories: string[];
  labels: Record<string, string>;
}) {
  return (
    <div className="ui-legend">
      {categories.map((category, index) => (
        <div className="ui-legend-item" key={category}>
          <Icon
            fill="currentColor"
            icon={Circle}
            size={10}
            style={{ color: chartColor(index) }}
          />
          <span className="ui-legend-item-content">{labels[category]}</span>
        </div>
      ))}
    </div>
  );
}
