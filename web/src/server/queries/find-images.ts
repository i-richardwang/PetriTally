import { and, eq, or, type SQLWrapper, sql } from "drizzle-orm";

import {
  experimentIdSchema,
  observationIdSchema,
  unitIdSchema,
} from "../../domain/experiments/schema";
import { resourceIdSchema } from "../../domain/identifiers/schema";
import type {
  ImagePlace,
  ImageSearchOverview,
} from "../../domain/images/read-model";
import { imageDigestSchema } from "../../domain/images/schema";
import { withTags } from "../corpus/public";
import { atImageObservation, atImageUnit } from "../experiments/public";
import { snapshot } from "../infra/db/client";
import {
  experimentObservationImages,
  experimentObservations,
  experiments,
  experimentUnits,
  images,
  modelSamples,
  models,
} from "../infra/db/schema";
import { imageFilenames } from "./image-filenames";

type Wanted =
  | { kind: "filename"; name: string }
  | { kind: "unit"; experiment: string; unit: string; observation?: string }
  | { kind: "sample"; model: string; digest: string };

function wanted(image: string): Wanted | null {
  const text = image.trim();
  const link = /^(?:[a-z]+:\/\/[^/]*)?(\/[^?#\s]*)(?:\?([^#\s]*))?/i.exec(text);
  const segments = link?.[1]?.split("/").filter(Boolean) ?? [];
  if (segments[0] === "experiments" && segments.length === 3) {
    const experiment = experimentIdSchema.safeParse(segments[1]);
    const unit = unitIdSchema.safeParse(segments[2]);
    const observation = observationIdSchema.safeParse(
      new URLSearchParams(link?.[2] ?? "").get("observation"),
    );
    if (!experiment.success || !unit.success) return null;
    return {
      kind: "unit",
      experiment: experiment.data,
      unit: unit.data,
      observation: observation.success ? observation.data : undefined,
    };
  }
  if (
    segments[0] === "models" &&
    segments[2] === "images" &&
    segments.length === 4
  ) {
    const model = resourceIdSchema.safeParse(segments[1]);
    const digest = imageDigestSchema.safeParse(segments[3]);
    if (!model.success || !digest.success) return null;
    return { kind: "sample", model: model.data, digest: digest.data };
  }
  return text ? { kind: "filename", name: text.toLowerCase() } : null;
}

function named(filename: SQLWrapper, name: string) {
  return or(
    sql`lower(${filename}) = ${name}`,
    sql`lower(regexp_replace(${filename}, '\\.[^.]*$', '')) = ${name}`,
  );
}

export async function findImages(
  image: string,
  model?: string,
  tag?: string,
): Promise<ImageSearchOverview[]> {
  const want = wanted(image);
  if (!want) return [];
  return snapshot(async (db) => {
    const [inExperiments, inCorpus] = await Promise.all([
      tag
        ? []
        : db
            .select({
              digest: experimentObservationImages.imageId,
              modelId: experiments.modelId,
              filename: experimentObservationImages.filename,
              experiment: experiments.name,
              unit: experimentUnits.code,
              observedOn: experimentObservations.observedOn,
            })
            .from(experimentObservationImages)
            .innerJoin(
              experiments,
              eq(experiments.id, experimentObservationImages.experimentId),
            )
            .innerJoin(experimentObservations, atImageObservation())
            .innerJoin(experimentUnits, atImageUnit())
            .where(
              and(
                model ? eq(experiments.modelId, model) : undefined,
                want.kind === "unit"
                  ? and(
                      eq(
                        experimentObservationImages.experimentId,
                        want.experiment,
                      ),
                      eq(experimentObservationImages.unitId, want.unit),
                      want.observation
                        ? eq(
                            experimentObservationImages.observationId,
                            want.observation,
                          )
                        : undefined,
                    )
                  : want.kind === "sample"
                    ? and(
                        eq(experiments.modelId, want.model),
                        eq(experimentObservationImages.imageId, want.digest),
                      )
                    : named(experimentObservationImages.filename, want.name),
              ),
            )
            .orderBy(
              experimentObservations.observedOn,
              experiments.name,
              experimentUnits.code,
            ),
      want.kind === "unit"
        ? []
        : db
            .select({
              digest: modelSamples.imageId,
              modelId: modelSamples.modelId,
              filename: modelSamples.filename,
            })
            .from(modelSamples)
            .where(
              and(
                model ? eq(modelSamples.modelId, model) : undefined,
                withTags(tag ? [tag] : []),
                want.kind === "sample"
                  ? and(
                      eq(modelSamples.modelId, want.model),
                      eq(modelSamples.imageId, want.digest),
                    )
                  : named(modelSamples.filename, want.name),
              ),
            )
            .orderBy(modelSamples.modelId),
    ]);
    // A unit link without an observation defaults to its latest photographed observation.
    const experimentRows =
      want.kind === "unit" && !want.observation
        ? inExperiments.slice(-1)
        : inExperiments;
    const found = new Map<string, ImageSearchOverview>();
    const place = (
      row: { digest: string; modelId: string; filename: string },
      where: ImagePlace,
    ) => {
      const key = `${row.digest}/${row.modelId}`;
      const entry = found.get(key) ?? {
        ref: { digest: row.digest, modelId: row.modelId },
        filename: row.filename,
        places: [],
      };
      entry.places.push(where);
      found.set(key, entry);
    };
    for (const { experiment, unit, observedOn, ...row } of experimentRows)
      place(row, { experiment, unit, observedOn });
    for (const row of inCorpus) place(row, { model: row.modelId });
    if (
      want.kind === "sample" &&
      !found.size &&
      !tag &&
      (!model || model === want.model)
    ) {
      const [known] = await db
        .select({ digest: images.id })
        .from(images)
        .innerJoin(models, eq(models.id, want.model))
        .where(eq(images.id, want.digest));
      if (known) {
        const names = await imageFilenames([want.digest], db);
        return [
          {
            ref: { digest: want.digest, modelId: want.model },
            filename: names.get(want.digest) ?? want.digest,
            places: [],
          },
        ];
      }
    }
    return [...found.values()];
  });
}
