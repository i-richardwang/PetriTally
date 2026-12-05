import { eq, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import {
  MODEL_RECORD_KINDS,
  type ModelRecordKind,
  type ModelRecords,
} from "../../domain/models/contracts";
import type { Executor } from "../infra/db/client";
import { single } from "../infra/db/client";
import {
  annotationChangesets,
  annotationRevisions,
  annotationRuns,
  annotations,
  experiments,
  modelSamples,
  modelUploads,
  modelVersions,
  trainingRecords,
  trainingSnapshots,
} from "../infra/db/schema";

// Exhaustive map of model-referencing tables; keeps catalog counts and delete guards in sync.
const MODEL_RECORD_COLUMNS: Record<ModelRecordKind, PgColumn> = {
  annotationRuns: annotationRuns.modelId,
  trainingSnapshots: trainingSnapshots.modelId,
  versions: modelVersions.modelId,
  uploads: modelUploads.modelId,
  experiments: experiments.modelId,
  annotations: annotations.modelId,
  revisions: annotationRevisions.modelId,
  changesets: annotationChangesets.modelId,
  samples: modelSamples.modelId,
  trainingRuns: trainingRecords.modelId,
};

export function modelRecordCounts(
  model: SQLWrapper | string,
  db: Executor,
): Record<ModelRecordKind, SQL<number>> {
  return buildModelRecords((kind) => {
    const column = MODEL_RECORD_COLUMNS[kind];
    return db.$count(column.table, eq(column, model));
  });
}

export async function modelRecords(
  model: string,
  db: Executor,
): Promise<ModelRecords> {
  const row = single(
    await db
      .select(modelRecordCounts(model, db))
      .from(sql`(select 1) as model_counts`),
    "model_counts",
  );
  return toModelRecords(row);
}

export function toModelRecords(
  row: Record<ModelRecordKind, unknown>,
): ModelRecords {
  return buildModelRecords((kind) => Number(row[kind]));
}

export function heldBy(records: ModelRecords): ModelRecordKind[] {
  return MODEL_RECORD_KINDS.filter((kind) => records[kind] > 0);
}

function buildModelRecords<T>(
  value: (kind: ModelRecordKind) => T,
): Record<ModelRecordKind, T> {
  return {
    annotationRuns: value("annotationRuns"),
    trainingSnapshots: value("trainingSnapshots"),
    versions: value("versions"),
    experiments: value("experiments"),
    annotations: value("annotations"),
    revisions: value("revisions"),
    changesets: value("changesets"),
    samples: value("samples"),
    trainingRuns: value("trainingRuns"),
    uploads: value("uploads"),
  };
}
