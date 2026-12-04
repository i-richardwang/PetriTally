import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import journal from "../drizzle/meta/_journal.json";

const MIGRATION = "0020_remove_annotation_grants";

test("removing grants keeps every review and records granted revisions as human decisions", async () => {
  const db = new PGlite();
  try {
    for (const entry of journal.entries.filter((e) => e.tag < MIGRATION))
      await db.exec(await Bun.file(`drizzle/${entry.tag}.sql`).text());
    const digest = "a".repeat(64),
      box = {
        id: "b1",
        class: "seed",
        bbox: { x: 1, y: 1, width: 4, height: 4 },
      },
      grant = "11111111-1111-4111-8111-111111111111",
      batch = "22222222-2222-4222-8222-222222222222",
      op = "33333333-3333-4333-8333-333333333333",
      revision = "44444444-4444-4444-8444-444444444444";
    await db.query(
      "insert into models(id,name,task,classes,counted_classes,area,annotation) values('detector','Detector','object_detection','[\"seed\"]','[\"seed\"]','image','{\"instructions\":\"Box seeds\"}')",
    );
    await db.query(
      "insert into images(id,width,height,bytes,received_at) values($1,64,64,33,now())",
      [digest],
    );
    await db.query(
      "insert into annotation_grants(id,actor,model_id,allowed,instructions_hash,max_ops,remaining) values($1,'owner','detector','[\"add\"]',$2,5,4)",
      [grant, "b".repeat(64)],
    );
    await db.query(
      "insert into annotation_changesets(id,model_id,title,actor,instructions_hash,frozen,created_at) values($1,'detector','Scan','agent',$2,true,now())",
      [batch, "b".repeat(64)],
    );
    await db.query(
      "insert into annotation_changeset_images(changeset_id,image_id,full_scan) values($1,$2,true)",
      [batch, digest],
    );
    await db.query(
      "insert into annotation_changeset_ops(id,changeset_id,image_id,op,delta,status,decided_by) values($1,$2,$3,$4,$5,'applied','agent')",
      [
        op,
        batch,
        digest,
        JSON.stringify({ type: "add", box }),
        JSON.stringify({ before: [], after: [box] }),
      ],
    );
    await db.query(
      "insert into annotation_revisions(id,image_id,model_id,actor,source,changeset_id,op_id,grant_id,before_complete,complete,ops,delta,created_at) values($1,$2,'detector','agent','grant',$3,$4,$5,false,true,$6,$7,now())",
      [
        revision,
        digest,
        batch,
        op,
        grant,
        JSON.stringify([{ type: "add", box }]),
        JSON.stringify({ before: [], after: [box] }),
      ],
    );
    await db.query(
      "insert into annotations(image_id,model_id,revision_id,complete,ai_applied,document,updated_at) values($1,'detector',$2,true,true,$3,now())",
      [
        digest,
        revision,
        JSON.stringify({
          schemaVersion: 1,
          image: { digest, width: 64, height: 64 },
          instances: [box],
        }),
      ],
    );

    await db.exec(await Bun.file(`drizzle/${MIGRATION}.sql`).text());

    expect(
      (
        await db.query(
          "select a.complete,a.document->'instances' as instances,r.source,r.op_id from annotations a join annotation_revisions r on r.id=a.revision_id",
        )
      ).rows,
    ).toEqual([
      { complete: true, instances: [box], source: "human", op_id: op },
    ]);
    expect(
      (
        await db.query(
          "select table_name,column_name from information_schema.columns where (table_name='annotations' and column_name='ai_applied') or (table_name='annotation_revisions' and column_name='grant_id') or table_name='annotation_grants'",
        )
      ).rows,
    ).toEqual([]);
    // Verify updating model instructions no longer triggers references to the dropped grants table.
    await db.exec(
      'update models set annotation=\'{"instructions":"Box every seed"}\'',
    );
    await expect(
      db.exec(
        `insert into annotation_revisions(id,image_id,model_id,actor,source,before_complete,complete,ops,delta,created_at) values(gen_random_uuid(),'${digest}','detector','agent','grant',false,true,'[]','{"before":[],"after":[]}',now())`,
      ),
    ).rejects.toThrow("revision_source");
    await expect(
      db.exec("update annotation_revisions set actor='other'"),
    ).rejects.toThrow("immutable");
  } finally {
    await db.close();
  }
});
