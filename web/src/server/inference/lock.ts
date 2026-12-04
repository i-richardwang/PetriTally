import { sql } from "drizzle-orm";

import type { Executor } from "../infra/db/client";

/** Serializes writes per (image, modelVersion). Key format is distinct from image digests to avoid colliding with lockImage. */
export async function lockDetection(
  digest: string,
  versionId: string,
  db: Executor,
): Promise<void> {
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`${digest}:${versionId}`}))`,
  );
}
