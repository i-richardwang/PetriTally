import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { TrainingRunConflictError } from "../../domain/training/errors";
import type {
  EpochObservation,
  ObservedEpoch,
} from "../../domain/training/history";
import type { Executor } from "../infra/db/client";
import { trainingEpochs } from "../infra/db/schema";

const SCORE_FIELDS = [
  "precision",
  "recall",
  "map50",
  "map50To95",
  "fitness",
  "learningRate",
] as const;

type EpochRow = typeof trainingEpochs.$inferSelect;
function epochColumns(report: EpochObservation) {
  return {
    trainBoxLoss: report.train?.box,
    trainClassificationLoss: report.train?.classification,
    trainRegressionLoss: report.train?.regression,
    valBoxLoss: report.val?.box,
    valClassificationLoss: report.val?.classification,
    valRegressionLoss: report.val?.regression,
    precision: report.precision,
    recall: report.recall,
    map50: report.map50,
    map50To95: report.map50To95,
    fitness: report.fitness,
    learningRate: report.learningRate,
  };
}
function toEpoch(row: EpochRow): ObservedEpoch {
  function losses(
    box: number | null,
    classification: number | null,
    regression: number | null,
  ) {
    return {
      ...(box !== null && { box }),
      ...(classification !== null && { classification }),
      ...(regression !== null && { regression }),
    };
  }
  const train = losses(
    row.trainBoxLoss,
    row.trainClassificationLoss,
    row.trainRegressionLoss,
  );
  const val = losses(
    row.valBoxLoss,
    row.valClassificationLoss,
    row.valRegressionLoss,
  );
  return {
    epoch: row.epoch,
    recordedAt: row.recordedAt.toISOString(),
    ...(Object.keys(train).length && { train }),
    ...(Object.keys(val).length && { val }),
    ...Object.fromEntries(
      SCORE_FIELDS.flatMap((k) => {
        const value = row[k];
        return value === null ? [] : [[k, value]];
      }),
    ),
  };
}

function epochStream(runId: string, attempt: number | null) {
  return and(
    eq(trainingEpochs.runId, runId),
    attempt === null
      ? isNull(trainingEpochs.attempt)
      : eq(trainingEpochs.attempt, attempt),
  );
}

/** Caller locks the job or offline record for this stream. Merge measured cells, atomically. */
export async function saveTrainingEpochs(
  runId: string,
  attempt: number | null,
  reports: EpochObservation[],
  at: Date,
  db: Executor,
) {
  if (!reports.length) return;
  const stream = epochStream(runId, attempt);
  const existing = await db
    .select()
    .from(trainingEpochs)
    .where(
      and(
        stream,
        inArray(
          trainingEpochs.epoch,
          reports.map(({ epoch }) => epoch),
        ),
      ),
    );
  const stored = new Map(existing.map((row) => [row.epoch, row]));
  type Cells = ReturnType<typeof epochColumns>;
  const additions = new Map<number, Partial<Cells>>();
  const changedColumns = new Set<keyof Cells>();
  for (const report of reports) {
    const changes = additions.get(report.epoch) ?? {};
    const row = stored.get(report.epoch);
    const cells = epochColumns(report);
    for (const key of Object.keys(cells) as (keyof typeof cells)[]) {
      const value = cells[key];
      if (value === undefined) continue;
      const old = changes[key] ?? row?.[key];
      if (old != null && old !== value)
        throw new TrainingRunConflictError(
          `Conflicting ${key} at epoch ${report.epoch}`,
        );
      if (old == null) {
        changes[key] = value;
        changedColumns.add(key);
      }
    }
    if (Object.keys(changes).length) additions.set(report.epoch, changes);
  }
  if (!additions.size) return;
  // Each row supplies only its new measurements. Preserve other cells and the original timestamp.
  const rows = Array.from(additions, ([epoch, cells]) => ({
    runId,
    attempt,
    epoch,
    recordedAt: at,
    ...cells,
  }));
  const set = Object.fromEntries(
    Array.from(changedColumns, (key) => {
      const column = trainingEpochs[key];
      return [
        key,
        sql`coalesce(${column}, excluded.${sql.identifier(column.name)})`,
      ];
    }),
  );
  await db
    .insert(trainingEpochs)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        trainingEpochs.runId,
        trainingEpochs.attempt,
        trainingEpochs.epoch,
      ],
      set,
    });
}

export async function listTrainingEpochs(
  runId: string,
  attempt: number | null,
  db: Executor,
): Promise<ObservedEpoch[]> {
  const rows = await db
    .select()
    .from(trainingEpochs)
    .where(epochStream(runId, attempt))
    .orderBy(asc(trainingEpochs.epoch));
  return rows.map(toEpoch);
}

export async function latestTrainingEpoch(
  runId: string,
  attempt: number,
  db: Executor,
): Promise<number | null> {
  const [previous] = await db
    .select({ epoch: trainingEpochs.epoch })
    .from(trainingEpochs)
    .where(epochStream(runId, attempt))
    .orderBy(desc(trainingEpochs.epoch))
    .limit(1);
  return previous?.epoch ?? null;
}
