import { eq } from "drizzle-orm";

import {
  ExperimentArchivedPinError,
  ExperimentRetiredPinError,
} from "../../domain/experiments/errors";
import type {
  ExperimentRef,
  ExperimentVersionPin,
} from "../../domain/experiments/schema";
import { ModelVersionNotFoundError } from "../../domain/models/errors";
import {
  type Executor,
  inTransaction,
  operationTime,
  single,
} from "../infra/db/client";
import { experiments, models } from "../infra/db/schema";
import { readModelVersion } from "../models/public";
import { lockExperiment, toExperiment } from "./records";

async function writeLifecycle(
  experiment: string,
  changes: Pick<
    Partial<typeof experiments.$inferInsert>,
    "archivedAt" | "pinnedVersionId"
  >,
  db: Executor,
) {
  return toExperiment(
    single(
      await db
        .update(experiments)
        .set(changes)
        .where(eq(experiments.id, experiment))
        .returning(),
      "experiments",
    ),
  );
}

export function archiveExperiment(
  { experiment }: ExperimentRef,
  db?: Executor,
) {
  return inTransaction(db, async (tx) => {
    const current = await lockExperiment(experiment, tx);
    if (current.archivedAt) return current;
    const model = single(
      await tx
        .select({ version: models.currentVersionId })
        .from(models)
        .where(eq(models.id, current.modelId))
        .for("share"),
      "models",
    );
    return writeLifecycle(
      experiment,
      {
        archivedAt: await operationTime(tx),
        pinnedVersionId: current.pinnedVersionId ?? model.version,
      },
      tx,
    );
  });
}

export function unarchiveExperiment(
  { experiment }: ExperimentRef,
  db?: Executor,
) {
  return inTransaction(db, async (tx) => {
    await lockExperiment(experiment, tx);
    return writeLifecycle(experiment, { archivedAt: null }, tx);
  });
}

export function setExperimentVersionPin(
  { experiment, versionId }: ExperimentVersionPin,
  db?: Executor,
) {
  return inTransaction(db, async (tx) => {
    const current = await lockExperiment(experiment, tx);
    if (versionId === null && current.archivedAt !== null)
      throw new ExperimentArchivedPinError(
        "Reopen an archived experiment before following the model default",
      );
    if (current.pinnedVersionId === versionId) return current;
    if (versionId !== null) {
      const version = await readModelVersion(versionId, tx);
      if (version?.modelId !== current.modelId)
        throw new ModelVersionNotFoundError(
          `Unknown version for ${current.modelId}: ${versionId}`,
        );
      if (!version.artifact)
        throw new ExperimentRetiredPinError(
          `Cannot pin a retired version: ${versionId}`,
        );
    }
    return writeLifecycle(experiment, { pinnedVersionId: versionId }, tx);
  });
}
