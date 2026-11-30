import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import journal from "../drizzle/meta/_journal.json";

test("existing reviews receive an immutable baseline with their stable box IDs and stored time", async () => {
  const db = new PGlite(),
    tag = "0017_annotation_changesets";
  try {
    for (const entry of journal.entries.filter((e) => e.tag < tag))
      await db.exec(await Bun.file(`drizzle/${entry.tag}.sql`).text());
    const digest = "a".repeat(64),
      box = {
        id: "old",
        class: "seed",
        bbox: { x: 2, y: 1, width: 3, height: 4 },
      };
    await db.query(
      "insert into models(id,name,task,classes,counted_classes,area,annotation) values('old','old','object_detection','[\"seed\"]','[\"seed\"]','image','{}')",
    );
    await db.query(
      "insert into images(id,width,height,bytes,received_at) values($1,64,64,33,now())",
      [digest],
    );
    await db.query(
      "insert into annotations(image_id,model_id,document,updated_at) values($1,'old',$2,now())",
      [
        digest,
        JSON.stringify({
          schemaVersion: 1,
          image: { digest, width: 64, height: 64 },
          instances: [box],
        }),
      ],
    );
    await db.exec(await Bun.file(`drizzle/${tag}.sql`).text());
    const { rows } = await db.query(
      "select a.complete,a.ai_applied,r.source,r.parent_revision_id,r.ops,r.created_at=a.updated_at as same_time from annotations a join annotation_revisions r on r.id=a.revision_id",
    );
    expect(rows).toEqual([
      {
        complete: true,
        ai_applied: false,
        source: "legacy",
        parent_revision_id: null,
        ops: [{ type: "add", box }],
        same_time: true,
      },
    ]);
    expect(
      (
        await db.query(
          "select confdeltype from pg_constraint where conname in ('annotation_revisions_image_id_images_id_fk','annotation_revisions_model_id_models_id_fk') order by conname",
        )
      ).rows,
    ).toEqual([{ confdeltype: "a" }, { confdeltype: "a" }]);
    await expect(
      db.exec("update annotations set revision_id=null"),
    ).rejects.toThrow("not-null");
    await db.exec("delete from annotations");
    for (const table of ["models", "images"])
      await expect(db.exec(`delete from ${table}`)).rejects.toThrow(
        "foreign key",
      );
    await expect(db.exec("delete from annotation_revisions")).rejects.toThrow();
    await expect(
      db.exec("update annotation_revisions set actor='other'"),
    ).rejects.toThrow();
  } finally {
    await db.close();
  }
});
