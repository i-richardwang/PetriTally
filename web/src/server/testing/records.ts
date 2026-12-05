import { and, eq } from "drizzle-orm";

import type { AnnotationRef } from "../../domain/annotation/schema";
import { listManifestRecords } from "../corpus/records";
import { database } from "../infra/db/client";
import { inferenceOutcomes } from "../infra/db/schema";
import { readReadings } from "../readings/public";

export async function readImageRecord(ref: { model: string; digest: string }) {
  return (
    (await listManifestRecords(ref.model, await database(), [], "image")).find(
      (record) => record.digest === ref.digest,
    ) ?? null
  );
}

export async function storedDetection(target: {
  versionId: string;
  digest: string;
}) {
  const db = await database();
  const [row] = await db
    .select({ document: inferenceOutcomes.document })
    .from(inferenceOutcomes)
    .where(
      and(
        eq(inferenceOutcomes.imageId, target.digest),
        eq(inferenceOutcomes.modelVersionId, target.versionId),
      ),
    );
  return row?.document ?? null;
}

export async function readAnnotation(ref: AnnotationRef) {
  return (await readReadings(ref, await database()))?.annotation ?? null;
}
