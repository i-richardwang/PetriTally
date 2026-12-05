import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import journal from "../drizzle/meta/_journal.json";

test("legacy memberships collapse per model, preserving tags, names, scope and the strictest historical split", async () => {
  const db = new PGlite();
  const migration = "0023_unified_model_corpus";
  try {
    for (const { tag } of journal.entries.filter((e) => e.tag < migration))
      await db.exec(await Bun.file(`drizzle/${tag}.sql`).text());
    const [a, b, c] = [1, 2, 3].map(
      (n) => `00000000-0000-4000-8000-00000000000${n}`,
    );
    const [one, two, three, four, five] = ["1", "2", "3", "4", "5"].map((c) =>
      c.repeat(64),
    );
    await db.exec(`insert into models(id,name,task,classes,counted_classes,area,annotation)
    select id,id,'object_detection','["seed"]','["seed"]','image','{}' from unnest(array['alpha','beta']) id;
    insert into datasets(id,name,model_id,created_at) values('${a}','Spring','alpha',now()),('${b}','Summer','alpha',now()),('${c}','Empty','beta',now());
    insert into images(id,width,height,bytes,received_at) select id,1,1,1,now() from unnest(array['${one}','${two}','${three}','${four}','${five}']) id;
    insert into dataset_images(dataset_id,image_id,filename,added_at,split) values
    ('${b}','${one}','later','2020-01-02','train'),('${a}','${one}','first','2020-01-01','val'),
    ('${b}','${two}','tie-loses','2020-02-01',null),('${a}','${two}','tie-wins','2020-02-01','val'),
    ('${a}','${three}','three',now(),null),('${a}','${four}','four',now(),null),('${a}','${five}','five',now(),'val');
    insert into dataset_snapshots(id,dataset_id,model_id,classes,area,created_at) values('snap','${a}','alpha','["seed"]','image',now());
    insert into training_records(id,model_id,created_at,recipe,dataset_snapshot_id) values('run','alpha',now(),'{}','snap');
    insert into training_jobs(id,model_id,dataset_snapshot_id,attempt,status) values('run','alpha','snap',0,'queued');
    insert into dataset_snapshot_images(snapshot_id,model_id,image_id,split,annotation) values
    ('snap','alpha','${four}','val','{}'),('snap','alpha','${five}','train','{}');`);
    await db.exec(await Bun.file(`drizzle/${migration}.sql`).text());
    expect(
      (
        await db.query(
          "select filename,split from model_samples order by image_id",
        )
      ).rows,
    ).toEqual([
      { filename: "first", split: "train" },
      { filename: "tie-wins", split: "val" },
      { filename: "three", split: null },
      { filename: "four", split: "val" },
      { filename: "five", split: "train" },
    ]);
    expect(
      (
        await db.query(
          "select added_at = '2020-01-01'::timestamptz as earliest from model_samples where filename='first'",
        )
      ).rows,
    ).toEqual([{ earliest: true }]);
    expect(
      (await db.query("select scope_label from training_jobs")).rows,
    ).toEqual([{ scope_label: "Spring" }]);
    expect(
      (await db.query("select id,name from model_sample_tags order by id"))
        .rows,
    ).toEqual([
      { id: a, name: "Spring" },
      { id: b, name: "Summer" },
      { id: c, name: "Empty" },
    ]);
    expect(
      (await db.query("select count(*)::int as n from model_sample_tag_items"))
        .rows,
    ).toEqual([{ n: 7 }]);
    await expect(
      db.exec(
        `insert into model_sample_tag_items values('${c}','alpha','${one}')`,
      ),
    ).rejects.toThrow();
    await db.exec(
      `delete from model_sample_tags where id='${a}';delete from models where id='beta'`,
    );
    expect(
      (await db.query("select count(*)::int as n from model_samples")).rows,
    ).toEqual([{ n: 5 }]);
    expect(
      (await db.query("select count(*)::int as n from model_sample_tag_items"))
        .rows,
    ).toEqual([{ n: 2 }]);
    expect(
      (
        await db.query(
          "select to_regclass('datasets') as sets,to_regclass('dataset_images') as members",
        )
      ).rows,
    ).toEqual([{ sets: null, members: null }]);
  } finally {
    await db.close();
  }
});
