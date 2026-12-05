import {
  createFileRoute,
  defaultStringifySearch,
  notFound,
  redirect,
  retainSearchParams,
  stripSearchParams,
} from "@tanstack/react-router";
import { z } from "zod";

import { unitPageHolding } from "../../domain/experiments/paging";
import type { UnitDetail } from "../../domain/experiments/read-model";
import {
  DEFAULT_UNIT_PAGE_SIZE,
  observationIdSchema,
  treatmentIdSchema,
  unitRefSchema,
} from "../../domain/experiments/schema";
import {
  UnitWorkbench,
  UnitWorkbenchSkeleton,
} from "../../features/experiments/UnitWorkbench";
import {
  unitTableSearch,
  unitTableSizeSchema,
} from "../../features/experiments/unit-table";
import { getUnitDetail } from "../../functions/experiments";
import { m } from "../../paraglide/messages";
import { documentTitle } from "../../ui/documentTitle";

const unitSearchSchema = z.object({
  observation: observationIdSchema.optional().catch(undefined),
  compare: observationIdSchema.optional().catch(undefined),
  treatment: treatmentIdSchema.optional().catch(undefined),
  size: unitTableSizeSchema,
  queue: z.literal("pending").optional().catch(undefined),
});

export const Route = createFileRoute(
  "/_workbench/experiments/$experiment/$unit",
)({
  validateSearch: unitSearchSchema,
  search: {
    // Preserve treatment filter and page size across unit-to-unit navigation;
    // external links must set both explicitly to avoid inheriting stale params.
    middlewares: [
      retainSearchParams(["treatment", "size"]),
      stripSearchParams({ size: DEFAULT_UNIT_PAGE_SIZE }),
    ],
  },
  loaderDeps: ({ search }) => ({
    observation: search.observation,
    queue: search.queue,
    treatment: search.treatment,
  }),
  loader: async ({ params, deps }) => {
    const ref = unitRefSchema.safeParse({
      experiment: params.experiment,
      unit: params.unit,
    });
    if (!ref.success) throw notFound();
    const series = await getUnitDetail({
      data: { ...ref.data, ...deps },
    });
    if (!series) throw notFound();
    // Redirect when the unit is outside the requested treatment filter;
    // explicitly clear `treatment` so retainSearchParams does not carry it over.
    if ("instead" in series) {
      throw redirect({
        to: "/experiments/$experiment/$unit",
        params,
        search: (previous) => ({
          ...previous,
          treatment: series.instead.treatment ?? undefined,
        }),
        replace: true,
      });
    }
    return series;
  },
  staticData: {
    crumbs: ({ loaderData, search }) => {
      const { experiment, unit, navigation } = loaderData as UnitDetail;
      const { size } = search as z.infer<typeof unitSearchSchema>;
      const table = defaultStringifySearch(
        unitTableSearch(unitPageHolding(navigation, size)),
      );
      return [
        { label: m.experiments_label(), href: "/experiments" },
        {
          label: experiment.name,
          href: `/experiments/${experiment.id}${table}`,
        },
        { label: unit.code },
      ];
    },
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: documentTitle(
          loaderData &&
            m.unit_title({
              code: loaderData.unit.code,
              experiment: loaderData.experiment.name,
            }),
        ),
      },
    ],
  }),
  pendingComponent: UnitPageSkeleton,
  component: UnitPage,
});

function UnitPage() {
  const { tags, pendingQueue, ...series } = Route.useLoaderData();
  const { compare, size } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <UnitWorkbench
      series={series}
      tags={tags}
      table={unitPageHolding(series.navigation, size)}
      compare={compare}
      pendingQueue={pendingQueue}
      onCompareChange={(compare) =>
        void navigate({ search: (previous) => ({ ...previous, compare }) })
      }
    />
  );
}

function UnitPageSkeleton() {
  const { compare } = Route.useSearch();
  return <UnitWorkbenchSkeleton comparing={compare !== undefined} />;
}
