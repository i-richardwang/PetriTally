import { type SQLWrapper, sql } from "drizzle-orm";

import { experiments, models } from "../infra/db/schema";

export const effectiveExperimentVersion = sql<
  string | null
>`coalesce(${experiments.pinnedVersionId}, ${models.currentVersionId})`;

export function currentVersion(modelId: SQLWrapper | string) {
  return sql`(
    select m.current_version_id
    from models m
    where m.id = ${modelId}
  )`;
}
