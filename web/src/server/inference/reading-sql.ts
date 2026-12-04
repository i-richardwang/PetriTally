import { type SQLWrapper, sql } from "drizzle-orm";

export function currentVersion(modelId: SQLWrapper | string) {
  return sql`(
    select m.current_version_id
    from models m
    where m.id = ${modelId}
  )`;
}

/** Prefers the model's current version once it has a detection, else falls back to the newest version that does. */
export function shownDetectingVersion(
  imageId: SQLWrapper,
  modelId: SQLWrapper | string,
) {
  return sql`coalesce(
    (
      select d.model_version_id
      from inference_outcomes d
      join models m on m.current_version_id = d.model_version_id
      where d.image_id = ${imageId}
        and m.id = ${modelId}
    ),
    (
      select d.model_version_id
      from inference_outcomes d
      join model_versions v on v.id = d.model_version_id
      where d.image_id = ${imageId}
        and v.model_id = ${modelId}
      order by v.created_at desc, v.id desc
      limit 1
    )
  )`;
}
