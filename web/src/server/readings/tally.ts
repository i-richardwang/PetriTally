import { type AnyColumn, type SQL, sql } from "drizzle-orm";

import type { Tally } from "../../domain/models/classes";

/** Computes class counts via Postgres `document_tally`. Prefer a reading's generated `tally` column when available. */
export function documentTally(document: SQL | AnyColumn) {
  return sql<Tally>`coalesce(document_tally(${document}), '{}'::jsonb)`;
}
