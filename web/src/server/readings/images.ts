import {
  and,
  desc,
  eq,
  exists,
  isNotNull,
  or,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { alias, type PgSelect } from "drizzle-orm/pg-core";

import {
  annotationReading,
  type ImageReadings,
  type Review,
} from "../../domain/annotation/readings";
import type {
  AnnotationDocument,
  AnnotationRef,
} from "../../domain/annotation/schema";
import type {
  AnnotationProgress,
  AnnotationProposal,
} from "../../domain/annotation-runs/schema";
import type { DetectionResult } from "../../domain/detection/schema";
import { ImageNotFoundError } from "../../domain/images/errors";
import type { Tally } from "../../domain/models/classes";
import { shownDetectingVersion } from "../inference/public";
import { database, type Executor } from "../infra/db/client";
import {
  annotationChangesets,
  annotationRuns,
  annotations,
  changesetImages,
  changesetOps,
  images,
  inferenceOutcomes,
} from "../infra/db/schema";

// Subqueries alias their tables so outer-query columns from the same table are never shadowed.

function proposalRunId(imageId: SQLWrapper, modelId: SQLWrapper | string) {
  const run = alias(annotationRuns, "proposal_run");
  return sql<
    string | null
  >`(select ${run.id} from ${annotationRuns} as ${run} where ${run.imageId} = ${imageId} and ${run.modelId} = ${modelId} and ${run.status} = 'succeeded' order by ${run.createdAt} desc, ${run.id} desc limit 1)`;
}

export function hasProposal(imageId: SQLWrapper, modelId: SQLWrapper) {
  const run = alias(annotationRuns, "proposal_run");
  return exists(
    sql`(select 1 from ${annotationRuns} as ${run} where ${run.imageId} = ${imageId} and ${run.modelId} = ${modelId} and ${run.status} = 'succeeded')`,
  );
}

export function hasDetection(imageId: SQLWrapper, version: SQLWrapper) {
  const outcome = alias(inferenceOutcomes, "detected_outcome");
  return exists(
    sql`(select 1 from ${inferenceOutcomes} as ${outcome} where ${outcome.imageId} = ${imageId} and ${outcome.modelVersionId} = ${version})`,
  );
}

/** Uses fixed table aliases; join at most once per query. */
export function imageReadings({
  imageId,
  modelId,
}: {
  imageId: SQLWrapper;
  modelId: SQLWrapper | string;
}) {
  const annotation = alias(annotations, "reading_annotations");
  const proposal = alias(annotationRuns, "reading_proposals");
  const active = alias(annotationRuns, "reading_runs");
  return {
    revisionId: annotation.revisionId,
    complete: sql<boolean>`coalesce(${annotation.complete},false)`,
    annotation: sql<AnnotationDocument | null>`${annotation.document}`,
    proposed: sql<boolean>`${proposal.id} is not null`,
    proposal: sql<AnnotationProposal | null>`case when ${proposal.result} is null then null else ${proposal.result} || jsonb_build_object('createdAt', to_char(${proposal.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) end`,
    proposalDocument: sql<AnnotationDocument | null>`${proposal.result}->'document'`,
    proposalTally: sql<Tally | null>`${proposal.tally}`,
    annotationTally: sql<Tally | null>`case when ${annotation.complete} then ${annotation.tally} else null end`,
    progress: sql<AnnotationProgress | null>`case when ${active.id} is null then null else jsonb_build_object('completed', ${active.completed}, 'total', ${active.total}) end`,
    join<Query extends PgSelect>(query: Query) {
      return query
        .leftJoin(
          annotation,
          and(eq(annotation.imageId, imageId), eq(annotation.modelId, modelId)),
        )
        .leftJoin(proposal, eq(proposal.id, proposalRunId(imageId, modelId)))
        .leftJoin(
          active,
          and(
            eq(active.imageId, imageId),
            eq(active.modelId, modelId),
            eq(active.status, "running"),
          ),
        );
    },
  };
}

export type JoinedReadings = ReturnType<typeof imageReadings>;

/** Uses a fixed table alias; join at most once per query. */
export function imageDetection({
  imageId,
  version,
}: {
  imageId: SQLWrapper;
  version: SQLWrapper;
}) {
  const detection = alias(inferenceOutcomes, "reading_detections");
  return {
    detected: sql<boolean>`${detection.imageId} is not null`,
    detection: sql<DetectionResult | null>`${detection.document}`,
    detectionTally: sql<Tally | null>`${detection.tally}`,
    join<Query extends PgSelect>(query: Query) {
      return query.leftJoin(
        detection,
        and(
          eq(detection.imageId, imageId),
          eq(detection.modelVersionId, version),
        ),
      );
    },
  };
}

export async function readAnnotationReading(ref: AnnotationRef) {
  const readings = await readReadings(ref, await database());
  if (!readings) throw new ImageNotFoundError("Image not found");
  return annotationReading(readings);
}

export async function readReadings(
  ref: AnnotationRef,
  db: Executor,
): Promise<ImageReadings | null> {
  const readings = imageReadings({ imageId: images.id, modelId: ref.modelId });
  const detection = imageDetection({
    imageId: images.id,
    version: shownDetectingVersion(images.id, ref.modelId),
  });
  const [calibration] = await db
    .select({ id: annotationChangesets.id })
    .from(changesetImages)
    .innerJoin(
      annotationChangesets,
      eq(annotationChangesets.id, changesetImages.changesetId),
    )
    .where(
      and(
        eq(changesetImages.imageId, ref.digest),
        // Calibrations are partial edits or full redraws of already-reviewed images; initial full scans are excluded.
        or(
          eq(changesetImages.fullScan, false),
          isNotNull(changesetImages.baseRevisionId),
        ),
        eq(annotationChangesets.modelId, ref.modelId),
        eq(annotationChangesets.frozen, true),
        exists(
          db
            .select({ one: sql`1` })
            .from(changesetOps)
            .where(
              and(
                eq(changesetOps.changesetId, changesetImages.changesetId),
                eq(changesetOps.imageId, changesetImages.imageId),
                eq(changesetOps.status, "pending"),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(annotationChangesets.createdAt))
    .limit(1);
  const [row] = await detection
    .join(
      readings.join(
        db
          .select({
            revisionId: readings.revisionId,
            complete: readings.complete,
            width: images.width,
            height: images.height,
            detection: detection.detection,
            annotation: readings.annotation,
            proposal: readings.proposal,
            progress: readings.progress,
          })
          .from(images)
          .$dynamic(),
      ),
    )
    .where(eq(images.id, ref.digest));
  return row ? { ref, ...row, calibration: calibration ?? null } : null;
}

export async function readReview(
  ref: AnnotationRef,
  filename: string,
  db: Executor,
): Promise<Review | null> {
  const readings = await readReadings(ref, db);
  return readings && { ...readings, filename };
}
