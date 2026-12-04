import { sql } from "drizzle-orm";

import type { Executor } from "../infra/db/client";

/** Serializes blob creation/deletion per image digest. Lock multiple digests in sorted order. */
export async function lockImage(digest: string, db: Executor): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${digest}))`);
}
