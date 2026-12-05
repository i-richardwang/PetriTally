import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import journal from "../drizzle/meta/_journal.json";

const migration = "0022_experiment_model_lifecycle";
async function legacyDatabase() {
  const db = new PGlite();
  for (const { tag } of journal.entries.filter((e) => e.tag < migration))
    await db.exec(await Bun.file(`drizzle/${tag}.sql`).text());
  return db;
}

async function upgrade(db: PGlite) {
  // Run statements separately so rollback cannot hide a late preflight check.
  const sql = await Bun.file(`drizzle/${migration}.sql`).text();
  for (const statement of sql.split("--> statement-breakpoint"))
    await db.exec(statement);
}

async function model(db: PGlite, id: string) {
  await db.query(
    `insert into models(id,name,task,classes,counted_classes,area,annotation)
     values($1,$1,'object_detection','["a","b"]','["a"]','image','{}')`,
    [id],
  );
}
async function experiment(db: PGlite) {
  const id = crypto.randomUUID();
  await db.query(
    `insert into experiments(id,name,plant_material,explant_type,base_medium,notes,inoculated_on,created_at)
     values($1,$2,'','','','','2026-01-01',now())`,
    [id, id],
  );
  return id;
}
async function observation(
  db: PGlite,
  exp: string,
  day: number,
  model: string,
  classes: string[],
) {
  const id = crypto.randomUUID();
  await db.query(
    `insert into experiment_observations(experiment_id,id,inoculated_on,observed_on,note,model_id,counted_classes,created_at)
     values($1,$2,'2026-01-01',$3,'',$4,$5,now())`,
    [exp, id, `2026-01-0${day}`, model, JSON.stringify(classes)],
  );
  return id;
}

for (const fallback of ["seed-detector", "alpha"]) {
  test(`migration preserves historical readings and binds empty experiments to ${fallback}`, async () => {
    const db = await legacyDatabase();
    try {
      for (const id of new Set(["alpha", "beta", fallback]))
        await model(db, id);
      const occupied = await experiment(db),
        empty = await experiment(db);
      const treatment = crypto.randomUUID(),
        unit = crypto.randomUUID();
      await db.query(
        "insert into experiment_treatments(experiment_id,id,name,note,position) values($1,$2,'T','',1)",
        [occupied, treatment],
      );
      await db.query(
        "insert into experiment_units(experiment_id,id,code,treatment_id) values($1,$2,'T-1',$3)",
        [occupied, unit, treatment],
      );
      for (const [index, classes] of [["a"], ["b", "a"]].entries()) {
        const day = await observation(db, occupied, index + 1, "beta", classes);
        const digest = String(index + 1).repeat(64),
          revision = crypto.randomUUID();
        await db.query(
          "insert into images(id,width,height,bytes,received_at) values($1,100,100,100,now())",
          [digest],
        );
        await db.query(
          "insert into experiment_observation_images(experiment_id,id,unit_id,observation_id,image_id,filename) values($1,$2,$3,$4,$5,'unit.jpg')",
          [occupied, crypto.randomUUID(), unit, day, digest],
        );
        await db.query(
          "insert into annotation_revisions(id,image_id,model_id,actor,source,before_complete,complete,ops,delta,created_at) values($1,$2,'beta','reviewer','legacy',false,true,'[]','{}',now())",
          [revision, digest],
        );
        await db.query(
          "insert into annotations(image_id,model_id,document,updated_at,revision_id) values($1,'beta',$2,now(),$3)",
          [
            digest,
            JSON.stringify({
              schemaVersion: 1,
              image: { digest, width: 100, height: 100 },
              instances: classes.map((name, i) => ({
                id: String(i),
                class: name,
                bbox: { x: i * 20, y: 0, width: 10, height: 10 },
              })),
            }),
            revision,
          ],
        );
      }
      const readings = async (binding: "o" | "e") =>
        (
          await db.query(`
        select o.observed_on::text as day, o.counted_classes, a.tally
        from experiment_observations o join experiments e on e.id=o.experiment_id
        join experiment_observation_images i on i.experiment_id=e.id and i.observation_id=o.id
        join annotations a on a.image_id=i.image_id and a.model_id=${binding}.model_id
        order by o.observed_on`)
        ).rows;
      const before = await readings("o");
      expect(before).toEqual([
        { day: "2026-01-01", counted_classes: ["a"], tally: { a: 1 } },
        {
          day: "2026-01-02",
          counted_classes: ["b", "a"],
          tally: { a: 1, b: 1 },
        },
      ]);
      await upgrade(db);
      expect(await readings("e")).toEqual(before);
      expect(
        (
          await db.query(
            "select id,model_id,pinned_version_id,archived_at from experiments",
          )
        ).rows,
      ).toEqual(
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
    } finally {
      await db.close();
    }
  });
}

test("mixed models abort before any lifecycle columns change", async () => {
  const db = await legacyDatabase();
  try {
    await model(db, "a");
    await model(db, "b");
    const exp = await experiment(db);
    await observation(db, exp, 1, "a", ["a"]);
    await observation(db, exp, 2, "b", ["b"]);
    await expect(upgrade(db)).rejects.toThrow(
      `Mixed observation models in experiments: ${exp}`,
    );
    expect(
      (
        await db.query(
          "select model_id from experiment_observations order by observed_on",
        )
      ).rows,
    ).toEqual([{ model_id: "a" }, { model_id: "b" }]);
    expect(
      (
        await db.query(
          "select column_name from information_schema.columns where table_name='experiments' and column_name in ('model_id','archived_at','pinned_version_id')",
        )
      ).rows,
    ).toEqual([]);
  } finally {
    await db.close();
  }
});

test("experiments survive a legacy database with an empty model catalog", async () => {
  const db = await legacyDatabase();
  try {
    await experiment(db);
    await upgrade(db);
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
