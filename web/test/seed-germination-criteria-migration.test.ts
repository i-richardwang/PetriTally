import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import journal from "../drizzle/meta/_journal.json";
import { SEED_ANNOTATION_CONFIG } from "../src/domain/models/annotation";

const MIGRATION = "0018_seed_germination_criteria";

const PREVIOUS_SHIPPED_INSTRUCTIONS = `Box every visible seed separately, whatever its state, and give each box one of
four states. A seed is germinated once a radicle or shoot has visibly broken
through its coat, and stays germinated whatever becomes of it. A seed that has
not germinated is empty when its coat holds no embryo, flat or hollow with
nothing filling it; dead when its embryo has visibly died, darkened, collapsed
or rotting; and ungerminated otherwise. Mark a box uncertain when its state
cannot be told. Enclose the seed body together with any radicle or shoot that
emerged from it. Seeds include opaque brown/gold and pale yellow/translucent
bodies with a coherent elongated outline; enclose the complete visible body,
including pale coat and tips, before minimizing background. Distinguish seeds
and their radicles and shoots from fibers and glare. Inspect touching clusters
for separate bodies at different angles; their rectangles may overlap naturally.
Do not force an expected count or mechanically shrink, expand or pad boxes.`;

async function deployed(instructions: string) {
  const db = new PGlite();
  for (const entry of journal.entries.filter((e) => e.tag < MIGRATION))
    await db.exec(await Bun.file(`drizzle/${entry.tag}.sql`).text());
  await db.query(
    "insert into models(id,name,task,classes,counted_classes,area,annotation) values('seed-detector','Seed germination','object_detection',$1,$2,'dish',$3)",
    [
      JSON.stringify(["ungerminated", "germinated", "empty", "dead"]),
      JSON.stringify(["ungerminated", "germinated", "dead"]),
      JSON.stringify({
        instructions,
        coreSize: 512,
        halo: 32,
        displayScale: 1,
      }),
    ],
  );
  await db.query(
    "insert into annotation_grants(id,actor,model_id,allowed,instructions_hash,max_ops,remaining,active) values($1,'tester','seed-detector','[\"update-class\"]',$2,10,10,true)",
    ["11111111-1111-4111-8111-111111111111", "a".repeat(64)],
  );
  await db.exec(await Bun.file(`drizzle/${MIGRATION}.sql`).text());
  return db;
}

test("unmodified seed-detector instructions upgrade to the unified criteria and revoke active grants", async () => {
  const db = await deployed(PREVIOUS_SHIPPED_INSTRUCTIONS);
  try {
    const model = await db.query<{ instructions: string }>(
      "select annotation->>'instructions' as instructions from models where id='seed-detector'",
    );
    expect(model.rows[0]?.instructions).toBe(
      SEED_ANNOTATION_CONFIG.instructions,
    );
    const grants = await db.query<{ active: boolean }>(
      "select active from annotation_grants where model_id='seed-detector'",
    );
    expect(grants.rows[0]?.active).toBe(false);
  } finally {
    await db.close();
  }
});

test("customized seed-detector instructions and their active grants stay untouched", async () => {
  const custom = "Custom lab criteria written by the operator.";
  const db = await deployed(custom);
  try {
    const model = await db.query<{ instructions: string }>(
      "select annotation->>'instructions' as instructions from models where id='seed-detector'",
    );
    expect(model.rows[0]?.instructions).toBe(custom);
    const grants = await db.query<{ active: boolean }>(
      "select active from annotation_grants where model_id='seed-detector'",
    );
    expect(grants.rows[0]?.active).toBe(true);
  } finally {
    await db.close();
  }
});
