import { asc, desc, sql } from "drizzle-orm";

import type { ExperimentOverview } from "../../domain/experiments/read-model";
import { toExperiment } from "../experiments/public";
import { type Executor, snapshot } from "../infra/db/client";
import {
  experimentObservations,
  experiments,
  experimentTreatments,
  experimentUnits,
} from "../infra/db/schema";

export function listExperimentOverviews(): Promise<ExperimentOverview[]> {
  return snapshot(queryExperimentOverviews);
}

// Table-qualified reference so correlated subqueries bind to the outer `experiments` row.
const outerExperimentId = sql`${experiments}.${sql.identifier(experiments.id.name)}`;

function countOf(
  table:
    | typeof experimentTreatments
    | typeof experimentUnits
    | typeof experimentObservations,
) {
  return sql<number>`(select count(*) from ${table} where ${table.experimentId} = ${outerExperimentId})`.mapWith(
    Number,
  );
}

async function queryExperimentOverviews(
  db: Executor,
): Promise<ExperimentOverview[]> {
  const rows = await db
    .select({
      experiment: experiments,
      treatments: countOf(experimentTreatments),
      units: countOf(experimentUnits),
      observations: countOf(experimentObservations),
      lastObservedOn: sql<
        string | null
      >`(select max(${experimentObservations.observedOn})::text from ${experimentObservations} where ${experimentObservations.experimentId} = ${outerExperimentId})`,
    })
    .from(experiments)
    .orderBy(
      desc(experiments.createdAt),
      asc(experiments.name),
      asc(experiments.id),
    );
  return rows.map((row) => ({
    ...row,
    experiment: toExperiment(row.experiment),
  }));
}
