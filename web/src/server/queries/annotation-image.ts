import { and, eq } from "drizzle-orm";

import type { AnnotationRef } from "../../domain/annotation/schema";
import {
  annotationImageName,
  pendingImageDigests,
} from "../annotations/public";
import { corpusNavigation } from "../corpus/public";
import { readUnclearImages } from "../images/public";
import { snapshot } from "../infra/db/client";
import { models, modelVersions } from "../infra/db/schema";
import { toModel } from "../models/public";
import { readReview } from "../readings/public";

export function annotationImage({
  queue,
  tag,
  version,
  ...ref
}: AnnotationRef & { queue?: boolean; tag?: string; version?: string }) {
  return snapshot(async (db) => {
    const pending = queue ? await pendingImageDigests(ref.modelId, db) : [];
    const before = pending.filter((item) => item < ref.digest);
    const after = pending.filter((item) => item > ref.digest);
    const own = pending.includes(ref.digest);
    const corpus = await corpusNavigation(
      ref.modelId,
      ref.digest,
      tag,
      db,
      !queue,
    );
    const filename =
      corpus?.sample.filename ??
      (await annotationImageName(ref.modelId, ref.digest, db));
    const [binding] = await db
      .select({ model: models, version: modelVersions.id })
      .from(models)
      .leftJoin(
        modelVersions,
        and(
          eq(modelVersions.modelId, models.id),
          eq(modelVersions.id, version ?? ""),
        ),
      )
      .where(eq(models.id, ref.modelId));
    if (!binding) return null;
    const current = binding.model.currentVersionId;
    const selectedVersionId = binding.version;
    const review = await readReview(
      ref,
      filename,
      db,
      selectedVersionId ?? current,
    );
    if (!review) return null;
    return {
      review,
      hasCurrentVersion: current !== null,
      selectedVersionId,
      corpus,
      model: toModel(binding.model),
      unclear: (await readUnclearImages([ref.digest], db)).has(ref.digest),
      queue: queue
        ? {
            previous: before.at(-1),
            next: after[0],
            nextPending: after[0] ?? before[0],
            position: {
              index: before.length + 1,
              total: pending.length + (own ? 0 : 1),
            },
          }
        : null,
    };
  });
}
