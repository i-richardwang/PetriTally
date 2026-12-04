import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import * as schema from "./schema";

export type Executor = PgDatabase<PgQueryResultHKT, typeof schema>;

const PGLITE_URL = "pglite://";
const MIGRATIONS_FOLDER = `${process.cwd()}/drizzle`;
const POOL_SIZE = 10;

export interface Connection {
  db: Executor;
  migrate: () => Promise<void>;
  close: () => Promise<void>;
}

export async function connect(url: string): Promise<Connection> {
  if (url.startsWith(PGLITE_URL)) {
    // Lazy-loaded dev dependency; omitted from production images.
    const [{ drizzle }, { migrate }] = await Promise.all([
      import("drizzle-orm/pglite"),
      import("drizzle-orm/pglite/migrator"),
    ]);
    const dataDir = url.slice(PGLITE_URL.length);
    const db = dataDir
      ? drizzle({ connection: { dataDir }, schema })
      : drizzle({ schema });
    return {
      db,
      migrate: () => migrate(db, { migrationsFolder: MIGRATIONS_FOLDER }),
      close: () => db.$client.close(),
    };
  }
  const client = postgres(url, { max: POOL_SIZE, onnotice: () => {} });
  const db = drizzlePostgres(client, { schema });
  return {
    db,
    migrate: () => migratePostgres(db, { migrationsFolder: MIGRATIONS_FOLDER }),
    close: () => client.end(),
  };
}
