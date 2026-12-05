import { or, type SQLWrapper, sql } from "drizzle-orm";

import {
  experimentIdSchema,
  observationIdSchema,
  unitIdSchema,
} from "../../domain/experiments/schema";
import { resourceIdSchema } from "../../domain/identifiers/schema";
import type { ImageSearchOverview } from "../../domain/images/read-model";
import { imageDigestSchema } from "../../domain/images/schema";
import { snapshot } from "../infra/db/client";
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
    const candidates = (() => {
      switch (want.kind) {
        case "sample":
          return sql`select m.id as model_id, i.id as image_id from models m cross join images i where m.id=${want.model} and i.id=${want.digest}`;
        case "unit":
          return sql`select e.model_id, i.image_id from experiment_observation_images i
            join experiments e on e.id=i.experiment_id
            join experiment_observations o on o.experiment_id=e.id and o.id=i.observation_id
            where e.id=${want.experiment} and i.unit_id=${want.unit}
            ${want.observation ? sql`and o.id=${want.observation}` : sql`order by o.observed_on desc, i.id limit 1`}`;
        case "filename":
          return sql`select e.model_id, i.image_id from experiment_observation_images i join experiments e on e.id=i.experiment_id
            where ${named(sql`i.filename`, want.name)}
            union select s.model_id,s.image_id from model_samples s where ${named(sql`s.filename`, want.name)}`;
      }
    })();
    const rows = await db
      .select({
        model_id: sql<string>`p.model_id`,
        image_id: sql<string>`p.image_id`,
        filename: sql<string | null>`p.filename`,
        experiment: sql<string | null>`p.experiment`,
        unit: sql<string | null>`p.unit`,
        observed_on: sql<string | null>`p.observed_on`,
      })
      .from(
        sql`(with candidates as (${candidates}), selected as (
        select distinct c.model_id,c.image_id from candidates c
        where true ${model ? sql`and c.model_id=${model}` : sql``}
        ${tag ? sql`and exists(select 1 from model_sample_tag_items t where (t.model_id,t.image_id)=(c.model_id,c.image_id) and t.tag_id=${tag})` : sql``}
      )
      select s.model_id,s.image_id,p.filename,p.experiment,p.unit,p.observed_on
      from selected s left join lateral (
        select i.filename,e.name as experiment,u.code as unit,o.observed_on::text as observed_on
        from experiment_observation_images i join experiments e on e.id=i.experiment_id
        join experiment_observations o on o.experiment_id=e.id and o.id=i.observation_id
        join experiment_units u on u.experiment_id=e.id and u.id=i.unit_id
        where e.model_id=s.model_id and i.image_id=s.image_id
        union all
        select c.filename,null,null,null from model_samples c where (c.model_id,c.image_id)=(s.model_id,s.image_id)
      ) p on true) p`,
      )
      .orderBy(
        sql`p.model_id,p.image_id,p.observed_on,p.experiment,p.unit,p.filename`,
      );
    const loose = rows
      .filter((row) => row.filename === null)
      .map((row) => row.image_id);
    const filenames = await imageFilenames(loose, db);
    const found = new Map<string, ImageSearchOverview>();
    for (const row of rows) {
      const key = `${row.model_id}/${row.image_id}`;
      const entry: ImageSearchOverview = found.get(key) ?? {
        ref: { modelId: row.model_id, digest: row.image_id },
        filename: row.filename ?? filenames.get(row.image_id) ?? row.image_id,
        places: [],
      };
      if (
        row.experiment !== null &&
        row.unit !== null &&
        row.observed_on !== null
      )
        entry.places.push({
          experiment: row.experiment,
          unit: row.unit,
          observedOn: row.observed_on,
        });
      else if (row.filename !== null)
        entry.places.push({ model: row.model_id });
      found.set(key, entry);
    }
    return [...found.values()];
  });
}
