import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import journal from "../drizzle/meta/_journal.json";

const migration = "0022_experiment_model_lifecycle";
for (const fallback of ["seed-detector", "alpha"]) {
  test(`experiment migration preserves records and uses ${fallback} for empty experiments`, async () => {
    const db = new PGlite();
    try {
      for (const { tag } of journal.entries.filter((e) => e.tag < migration))
        await db.exec(await Bun.file(`drizzle/${tag}.sql`).text());
      for (const id of new Set(["alpha", "beta", fallback]))
        await db.query(
          "insert into models(id,name,task,classes,counted_classes,area,annotation) values($1,$1,'object_detection',$2,$3,'image','{}')",
          [
            id,
            JSON.stringify(
              id === "beta" ? ["b", "a", "c"] : ["a", "b", "other"],
            ),
            JSON.stringify(["b"]),
          ],
        );
      const occupied = crypto.randomUUID(),
        empty = crypto.randomUUID();
      for (const id of [occupied, empty])
        await db.query(
          "insert into experiments(id,name,plant_material,explant_type,base_medium,notes,inoculated_on,created_at) values($1,$2,'','','','','2026-01-01',now())",
          [id, id],
        );
      for (const [day, model, classes] of [
        ["2026-01-03", "alpha", ["other"]],
        ["2026-01-02", "beta", ["c"]],
        ["2026-01-04", "alpha", ["a", "other", "b"]],
      ])
        await db.query(
          "insert into experiment_observations(experiment_id,id,inoculated_on,observed_on,note,model_id,counted_classes,created_at) values($1,$2,'2026-01-01',$3,'',$4,$5,now())",
          [occupied, crypto.randomUUID(), day, model, JSON.stringify(classes)],
        );
      await db.exec(await Bun.file(`drizzle/${migration}.sql`).text());
      const models = await db.query(
        "select id,model_id,pinned_version_id,archived_at from experiments",
      );
      expect(models.rows).toEqual(
        expect.arrayContaining([
          {
            id: occupied,
            model_id: "beta",
            pinned_version_id: null,
            archived_at: null,
          },
          {
            id: empty,
            model_id: fallback,
            pinned_version_id: null,
            archived_at: null,
          },
        ]),
      );
      expect(
        (
          await db.query(
            "select counted_classes from experiment_observations order by observed_on",
          )
        ).rows,
      ).toEqual([
        { counted_classes: ["c"] },
        { counted_classes: ["b"] },
        { counted_classes: ["b", "a"] },
      ]);
    } finally {
      await db.close();
    }
  });
}

test("experiments survive a legacy database with an empty model catalog", async () => {
  const db = new PGlite();
  try {
    for (const { tag } of journal.entries.filter((e) => e.tag < migration))
      await db.exec(await Bun.file(`drizzle/${tag}.sql`).text());
    await db.query(
      "insert into experiments(id,name,plant_material,explant_type,base_medium,notes,inoculated_on,created_at) values($1,'Legacy','','','','','2026-01-01',now())",
      [crypto.randomUUID()],
    );
    await db.exec(await Bun.file(`drizzle/${migration}.sql`).text());
    expect(
      (
        await db.query(
          "select e.model_id, m.counted_classes from experiments e join models m on m.id=e.model_id",
        )
      ).rows,
    ).toEqual([
      {
        model_id: "seed-detector",
        counted_classes: ["ungerminated", "germinated", "dead"],
      },
    ]);
  } finally {
    await db.close();
  }
});
