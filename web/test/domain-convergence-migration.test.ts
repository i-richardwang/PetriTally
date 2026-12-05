import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";

import journal from "../drizzle/meta/_journal.json";

const migration = "0024_schema_hygiene_and_photo_inbox";
async function upgrade(
  exec: (sql: string) => Promise<unknown>,
  query: (sql: string) => Promise<unknown[]>,
) {
  for (const entry of journal.entries.filter((entry) => entry.tag < migration))
    await exec(await Bun.file(`drizzle/${entry.tag}.sql`).text());
  const image = "a".repeat(64),
    other = "b".repeat(64);
  const batch = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    run = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    revision = crypto.randomUUID();
  await exec(`
    insert into users(id,name,email,role,created_at,updated_at) values ('owner','Owner','x@test.org','member',now(),now());
    insert into models(id,name,task,classes,counted_classes,area,annotation) values ('m','Model','object_detection','["seed"]','["seed"]','image','{}');
    insert into images(id,width,height,bytes,received_at) values ('${image}',1,1,1,now()),('${other}',1,1,1,now());
    insert into unclear_images values ('${image}');
    insert into model_samples(model_id,image_id,filename,added_at) values ('m','${image}','A',now()),('m','${other}','B',now());
    insert into photo_batches values ('${batch}','owner','Old','2020-01-01'),('${run}','owner','New','2021-01-01');
    insert into photo_batch_photos values ('${batch}','${image}','earliest.jpg'),('${run}','${image}','later.jpg'),('${run}','${other}','other.jpg');
    insert into annotation_changesets(id,model_id,title,actor,instructions_hash,created_at) values ('${batch}','m','','agent','x',now());
    insert into annotation_changeset_images(changeset_id,image_id,full_scan,scan_status) values ('${batch}','${image}',true,'confirmed');
    insert into annotation_revisions(id,image_id,model_id,actor,source,before_complete,complete,ops,delta,created_at)
      values ('${revision}','${image}','m','legacy','legacy',false,true,'[]','{"before":[],"after":[]}',now());
    insert into annotations(image_id,model_id,revision_id,document,updated_at,complete) values
      ('${image}','m','${revision}','{"image":{"digest":"${image}"},"instances":[]}',now(),true);
    insert into annotation_runs(id,image_id,model_id,definition,status,completed,total,created_at,updated_at,result) values
      ('${run}','${image}','m','{}','succeeded',1,1,now(),now(),'{"changesetId":"${batch}","document":{"instances":[]}}'),
      ('historical-run','${other}','m','{"baseRevisionId":"${revision}","inputUncertainIds":null}','running',0,1,now(),now(),null);
    insert into annotation_tasks(run_id,task_id,region) values ('${run}','finished','{}'),('historical-run','active','{}');
    insert into annotation_previews(run_id,task_id,proposal_id,response) values ('${run}','finished','p','{}'),('historical-run','active','q','{}');
  `);
  await exec(await Bun.file(`drizzle/${migration}.sql`).text());
  expect(
    await query("select filename from photo_inbox order by filename"),
  ).toEqual([{ filename: "earliest.jpg" }, { filename: "other.jpg" }]);
  expect(
    await query(
      "select unclear,split from model_samples join images on id=image_id order by id",
    ),
  ).toEqual([
    { unclear: true, split: "train" },
    { unclear: false, split: "val" },
  ]);
  expect(
    await query(
      "select actor,source,revision_id::text from annotation_revisions join annotations on revision_id=id",
    ),
  ).toEqual([{ actor: "system", source: "human", revision_id: revision }]);
  expect(
    await query(
      `select changeset_id::text as id from annotation_runs where id='${run}'`,
    ),
  ).toEqual([{ id: batch }]);
  expect(
    await query(
      "select task_id,definition->>'baseRevisionId' as base, definition->>'inputUncertainIds' as uncertain from annotation_previews join annotation_runs on run_id=id",
    ),
  ).toEqual([{ task_id: "active", base: revision, uncertain: "[]" }]);
  expect(
    await query("select count(*)::int as n from annotation_tasks"),
  ).toEqual([{ n: 2 }]);
}
test("0024 preserves historical records and inbox ownership during upgrade", async () => {
  const db = new PGlite();
  try {
    await upgrade(
      (s) => db.exec(s),
      async (s) => (await db.query(s)).rows,
    );
  } finally {
    await db.close();
  }
});
const url = process.env.SEEDBUDDY_TEST_DATABASE_URL;
test.skipIf(!url)(
  "PostgreSQL upgrades a populated 0023 database with the production SQL",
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
