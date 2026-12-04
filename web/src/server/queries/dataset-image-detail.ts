import { and, eq, sql } from "drizzle-orm";

import type {
  DatasetImageDetail,
  DatasetImageStep,
} from "../../domain/datasets/read-model";
import type { DatasetImageRef } from "../../domain/datasets/schema";
import { pendingImageStats } from "../annotations/public";
import { datasetMembershipOrder, readDataset } from "../datasets/public";
import { readUnclearImages } from "../images/public";
import { snapshot } from "../infra/db/client";
import { annotations, datasetImages } from "../infra/db/schema";
import { requireModel } from "../models/public";
import { readReview } from "../readings/public";

export async function datasetImageDetail(
  ref: DatasetImageRef,
  pendingAi = false,
): Promise<DatasetImageDetail | null> {
  return snapshot(async (db) => {
    const dataset = await readDataset(ref.dataset, db);
    if (!dataset) return null;
    const model = await requireModel(dataset.modelId, db);
    const members = await db
      .select({
        digest: datasetImages.imageId,
        filename: datasetImages.filename,
        split: datasetImages.split,
        pending: pendingImageStats(datasetImages.imageId, dataset.modelId)
          .hasPendingAi,
        reviewed: sql<boolean>`coalesce(${annotations.complete}, false)`,
      })
      .from(datasetImages)
      .leftJoin(
        annotations,
        and(
          eq(annotations.imageId, datasetImages.imageId),
          eq(annotations.modelId, dataset.modelId),
        ),
      )
      .where(eq(datasetImages.datasetId, ref.dataset))
      .orderBy(...datasetMembershipOrder());
    const index = members.findIndex((member) => member.digest === ref.digest);
    if (index < 0) return null;
    const member = members[index]!;
    const review = await readReview(
      { digest: ref.digest, modelId: dataset.modelId },
      member.filename,
      db,
    );
    if (!review) return null;
    const unclear = await readUnclearImages([ref.digest], db);
    const toStep = (
      neighbour: (typeof members)[number] | undefined,
    ): DatasetImageStep | null =>
      neighbour
        ? { digest: neighbour.digest, filename: neighbour.filename }
        : null;
    const queue = pendingAi
      ? members.filter((item) => item.pending || item.digest === ref.digest)
      : members;
    const current = queue.findIndex((item) => item.digest === ref.digest);
    const following = [...queue.slice(current + 1), ...queue.slice(0, current)];
    return {
      dataset,
      model,
      review,
      unclear: unclear.has(ref.digest),
      split: member.split,
      position: { index: current + 1, total: queue.length },
      previous: toStep(queue[current - 1]),
      next: toStep(queue[current + 1]),
      nextUnreviewed: toStep(
        following.find((item) => (pendingAi ? item.pending : !item.reviewed)),
      ),
    };
  });
}
