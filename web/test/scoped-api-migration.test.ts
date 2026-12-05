import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";

import journal from "../drizzle/meta/_journal.json";

async function upgrade(
  exec: (sql: string) => Promise<unknown>,
  query: (sql: string) => Promise<Record<string, unknown>[]>,
) {
  const migration = "0026_scoped_api_and_mcp_unification";
  for (const { tag } of journal.entries.filter(
    (entry) => entry.tag < migration,
  ))
    await exec(await Bun.file(`drizzle/${tag}.sql`).text());
  await exec(`
    INSERT INTO users (id,name,email,email_verified,role,created_at,updated_at) VALUES ('owner','Owner','owner@test',true,'member',now(),now());
    INSERT INTO api_keys (id,config_id,key,reference_id,permissions,created_at,updated_at)
    SELECT id,'default','hash-'||id,'owner',p,now(),now() FROM (VALUES
      ('experiment','{"experiments":["access"],"annotation":["access"]}'),
      ('transfer','{"transfer":["access"]}'),
      ('both','{"experiments":["access"],"transfer":["access"],"custom":["read"]}'),
      ('annotation','{"annotation":["access"]}'), ('none',NULL)
    ) AS old(id,p);
    INSERT INTO oauth_resources(id,identifier,name) VALUES ('old','https://lab.example/api/annotation/mcp','Annotation');
    INSERT INTO oauth_clients(id,client_id,scopes,redirect_uris) VALUES ('c','client',NULL,ARRAY[]::text[]);
    INSERT INTO oauth_client_resources(id,client_id,resource_id) VALUES ('link','client','https://lab.example/api/annotation/mcp');
    INSERT INTO oauth_consents(id,client_id,user_id,scopes,resources,created_at,updated_at) VALUES
      ('grant','client','owner',ARRAY['offline_access'],ARRAY['https://lab.example/api/annotation/mcp'],now(),now());
    INSERT INTO oauth_refresh_tokens(id,token,client_id,user_id,scopes,resources,created_at,expires_at) VALUES
      ('refresh','refresh-hash','client','owner',ARRAY['offline_access'],ARRAY['https://lab.example/api/annotation/mcp'],now(),now()+interval '1 day');
    INSERT INTO oauth_access_tokens(id,token,client_id,user_id,scopes,resources,created_at,expires_at) VALUES
      ('access','access-hash','client','owner',ARRAY['profile'],ARRAY['https://lab.example/api/experiments/mcp'],now(),now()+interval '1 hour');
  `);
  await exec(await Bun.file(`drizzle/${migration}.sql`).text());
  const keys = await query(
    "select id,key,permissions::jsonb as permissions from api_keys order by id",
  );
  expect(
    Object.fromEntries(keys.map((row) => [row.id, row.permissions])),
  ).toEqual({
    experiment: {
      experiments: ["access"],
      annotation: ["access"],
      models: ["access"],
    },
    transfer: { models: ["access"] },
    both: { models: ["access"], experiments: ["access"], custom: ["read"] },
    annotation: { annotation: ["access"] },
    none: null,
  });
  expect(keys.every((row) => row.key === `hash-${row.id}`)).toBe(true);
  const [grant] = await query("select scopes,resources from oauth_consents");
  expect(grant?.resources).toEqual(["https://lab.example/api/mcp"]);
  expect((grant!.scopes as string[]).sort()).toEqual([
    "annotation",
    "offline_access",
  ]);
  const [client] = await query("select scopes from oauth_clients");
  expect((client!.scopes as string[]).sort()).toEqual([
    "annotation",
    "email",
    "offline_access",
    "openid",
    "profile",
  ]);
  for (const [table, token, scopes] of [
    ["oauth_refresh_tokens", "refresh-hash", ["annotation", "offline_access"]],
    [
      "oauth_access_tokens",
      "access-hash",
      ["experiments", "models", "profile"],
    ],
  ] as const) {
    const [row] = await query(`select scopes,resources,token from ${table}`);
    expect(row!.token).toBe(token);
    expect(row!.resources).toEqual(["https://lab.example/api/mcp"]);
    expect((row!.scopes as string[]).sort()).toEqual([...scopes]);
  }
  expect(
    await query(
      "select id from oauth_client_resources where resource_id='https://lab.example/api/mcp'",
    ),
  ).toHaveLength(1);
}

test("PGlite preserves API key and OAuth grants during the scope upgrade", async () => {
  const db = new PGlite();
  try {
    await upgrade(
      (s) => db.exec(s),
      async (s) => (await db.query<Record<string, unknown>>(s)).rows,
    );
  } finally {
    await db.close();
  }
});
const url = process.env.SEEDBUDDY_TEST_DATABASE_URL;
test.skipIf(!url)(
  "PostgreSQL preserves API key and OAuth grants during the scope upgrade",
  async () => {
    const name = `vitroflow_migration_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = postgres(url!, { max: 1, onnotice: () => {} });
    try {
      await admin`create database ${admin(name)}`;
      const temp = new URL(url!);
      temp.pathname = `/${name}`;
      const db = postgres(temp.href, { max: 1, onnotice: () => {} });
      try {
        await upgrade(
          (s) => db.unsafe(s).simple(),
          async (s) => Array.from(await db.unsafe(s)),
        );
      } finally {
        await db.end();
        await admin`drop database ${admin(name)}`;
      }
    } finally {
      await admin.end();
    }
  },
);
