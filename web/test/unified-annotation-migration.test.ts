import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";

import journal from "../drizzle/meta/_journal.json";

const MIGRATION = "0021_unified_annotation";

test("legacy runs become frozen suggestions idempotently and canonical rows remain verbatim", async () => {
  const db = new PGlite();
  try {
    for (const { tag } of journal.entries.filter(
      (item) => item.tag < MIGRATION,
    ))
      await db.exec(await Bun.file(`drizzle/${tag}.sql`).text());
    await db.exec(`insert into models(id,name,task,classes,counted_classes,area,annotation)
      values('old','Old model','object_detection','["seed"]','["seed"]','image','{}')`);

    const draft = "a".repeat(64);
    const confirmed = "b".repeat(64);
    const empty = "c".repeat(64);
    const alreadyMigrated = "d".repeat(64);
    const unlinkedScoped = "5".repeat(64);
    const scoped = "e".repeat(64);
    const unannotated = "f".repeat(64);
    const historicScan = "1".repeat(64);
    const historicReverted = "2".repeat(64);
    const historicEdited = "3".repeat(64);
    const supersededEmptyScan = "4".repeat(64);
    const existingBatch = crypto.randomUUID();
    const scopedBatch = crypto.randomUUID();
    const supersededBatch = crypto.randomUUID();
    const box = {
      id: "seed",
      class: "seed",
      bbox: { x: 8, y: 2, width: 3, height: 4 },
    };
    const document = (digest: string, instances = [box]) => ({
      schemaVersion: 1,
      image: { digest, width: 64, height: 64 },
      instances,
    });

    for (const digest of [
      draft,
      confirmed,
      empty,
      alreadyMigrated,
      scoped,
      unlinkedScoped,
      unannotated,
      historicScan,
      historicReverted,
      historicEdited,
      supersededEmptyScan,
    ])
      await db.query(
        "insert into images(id,width,height,bytes,received_at) values($1,64,64,33,now())",
        [digest],
      );

    for (const digest of [draft, confirmed, supersededEmptyScan]) {
      const id = crypto.randomUUID();
      const complete = digest !== draft;
      const saved = { ...box, id: `human-${digest[0]}` };
      await db.query(
        `insert into annotation_revisions
        (id,image_id,model_id,actor,source,before_complete,complete,ops,delta,created_at)
        values($1,$2,'old','reviewer','human',false,$3,$4,$5,'2026-12-01T00:00:00Z')`,
        [
          id,
          digest,
          complete,
          JSON.stringify([{ type: "add", box: saved }]),
          JSON.stringify({ before: [], after: [saved] }),
        ],
      );
      await db.query(
        `insert into annotations(image_id,model_id,revision_id,complete,document,updated_at)
        values($1,'old',$2,$3,$4,'2026-12-01T00:00:00Z')`,
        [digest, id, complete, JSON.stringify(document(digest, [saved]))],
      );
    }

    for (const [digest, id, full] of [
      [alreadyMigrated, existingBatch, true],
      [scoped, scopedBatch, false],
      [supersededEmptyScan, supersededBatch, true],
    ] as const) {
      await db.query(
        `insert into annotation_changesets (id,model_id,title,actor,instructions_hash,frozen,created_at)
        values($1,'old','existing','agent','rules',true,now())`,
        [id],
      );
      await db.query(
        "insert into annotation_changeset_images (changeset_id,image_id,full_scan) values($1,$2,$3)",
        [id, digest, full],
      );
    }

    for (const [id, digest, createdAt, changesetId] of [
      ["legacy-draft-older", draft, "2026-12-01T12:00:00Z"],
      ["legacy-draft", draft, "2026-12-02T00:00:00Z"],
      ["legacy-confirmed", confirmed, "2026-12-02T00:00:00Z"],
      ["legacy-empty", empty, "2026-12-02T00:00:00Z"],
      ["legacy-unannotated", unannotated, "2026-12-02T00:00:00Z"],
      [existingBatch, alreadyMigrated, "2026-12-02T00:00:00Z"],
      ["legacy-scoped", unlinkedScoped, "2026-12-02T00:00:00Z"],
      [scopedBatch, scoped, "2026-12-02T00:00:00Z", scopedBatch],
    ])
      await db.query(
        `insert into annotation_runs
      (id,image_id,model_id,definition,status,completed,total,created_at,updated_at,result)
      values($1,$2,'old',$5,'succeeded',1,1,$3,$3,$4)`,
        [
          id,
          digest,
          createdAt,
          JSON.stringify({
            document: document(
              digest!,
              digest === empty
                ? []
                : id === "legacy-draft-older"
                  ? [{ ...box, id: "older-seed" }]
                  : [box],
            ),
            uncertainIds: [box.id],
            changesetId,
          }),
          JSON.stringify({
            scope:
              digest === unlinkedScoped || digest === scoped
                ? [box.bbox]
                : digest === empty
                  ? null
                  : undefined,
          }),
        ],
      );

    async function previousScan(
      digest: string,
      status: "confirmed" | "reverted" | "edited",
    ) {
      const reverted = status === "reverted";
      const saved =
        status === "edited" ? { ...box, bbox: { ...box.bbox, x: 12 } } : box;
      const batch = crypto.randomUUID(),
        op = crypto.randomUUID(),
        revision = crypto.randomUUID();
      const delta = { before: [], after: [saved] };
      await db.query(
        `insert into annotation_changesets(id,model_id,title,actor,instructions_hash,frozen,created_at)
         values($1,'old','history','agent','rules',true,now())`,
        [batch],
      );
      await db.query(
        "insert into annotation_changeset_images(changeset_id,image_id,full_scan) values($1,$2,true)",
        [batch, digest],
      );
      await db.query(
        `insert into annotation_changeset_ops(id,changeset_id,image_id,op,delta,status)
         values($1,$2,$3,$4,$5,$6)`,
        [
          op,
          batch,
          digest,
          JSON.stringify({ type: "add", box }),
          JSON.stringify({ before: [], after: [box] }),
          reverted ? "reverted" : "applied",
        ],
      );
      await db.query(
        `insert into annotation_revisions(id,image_id,model_id,actor,source,changeset_id,op_id,before_complete,complete,ops,delta,created_at)
         values($1,$2,'old','reviewer','human',$3,$4,false,true,$5,$6,now())`,
        [
          revision,
          digest,
          batch,
          op,
          JSON.stringify([{ type: "add", box: saved }]),
          JSON.stringify(delta),
        ],
      );
      let head = revision;
      if (reverted) {
        head = crypto.randomUUID();
        await db.query(
          `insert into annotation_revisions(id,image_id,model_id,actor,source,parent_revision_id,changeset_id,op_id,before_complete,complete,ops,delta,created_at)
           values($1,$2,'old','reviewer','revert',$3,$4,$5,true,false,$6,$7,now())`,
          [
            head,
            digest,
            revision,
            batch,
            op,
            JSON.stringify([{ type: "remove", boxId: box.id }]),
            JSON.stringify({ before: [box], after: [] }),
          ],
        );
      }
      await db.query(
        `insert into annotations(image_id,model_id,revision_id,complete,document,updated_at)
         values($1,'old',$2,$3,$4,now())`,
        [
          digest,
          head,
          !reverted,
          JSON.stringify(document(digest, reverted ? [] : [saved])),
        ],
      );
      return { batch, op, revision, delta };
    }
    const ownership = await previousScan(historicScan, "confirmed");
    const priorUndo = await previousScan(historicReverted, "reverted");
    const edited = await previousScan(historicEdited, "edited");

    const archived = { changesetId: existingBatch, split: "train" };
    await db.exec(`insert into datasets(id,name,model_id,created_at)
      values('8b6dc8fd-e1a0-49b5-adfe-645b8de12e63','old-dataset','old',now());
      insert into dataset_snapshots(id,dataset_id,model_id,area,classes,created_at)
      values('old-snapshot','8b6dc8fd-e1a0-49b5-adfe-645b8de12e63','old','image','["seed"]',now());
      insert into training_records(id, model_id, dataset_snapshot_id, recipe, created_at)
      values('old-job','old','old-snapshot','{}',now());`);
    await db.query(
      `insert into training_jobs(id,model_id,dataset_snapshot_id,attempt,status,overlay)
      values('old-job','old','old-snapshot',0,'queued',$1)`,
      [JSON.stringify(archived)],
    );

    await db.query(
      `insert into model_versions(id, model_id, classes, created_at, source, artifact, training_record_id)
       values('old-version','old','["seed"]',now(),$1,$2,'old-job')`,
      [
        JSON.stringify({ kind: "builtin" }),
        JSON.stringify({ kind: "traditional", digest: "a".repeat(64) }),
      ],
    );
    const historicalRows = () =>
      Promise.all(
        [
          "annotations",
          "annotation_revisions",
          "training_records",
          "dataset_snapshots",
          "model_versions",
          "annotation_runs",
        ].map(
          async (table) =>
            (await db.query(`select * from ${table} order by 1`)).rows,
        ),
      );
    const suggestions = () =>
      Promise.all(
        [
          "annotation_changesets",
          "annotation_changeset_images",
          "annotation_changeset_ops",
        ].map(
          async (table) =>
            (await db.query(`select * from ${table} order by 1, 2`)).rows,
        ),
      );
    const before = await historicalRows();
    const jobs = await db.query(
      "select to_jsonb(j) - 'overlay' as job, overlay as config from training_jobs j order by id",
    );
    const migration = await Bun.file(`drizzle/${MIGRATION}.sql`).text();
    await db.exec(migration);
    const once = await suggestions();
    await db.exec(migration);

    expect(await historicalRows()).toEqual(before);
    expect(await suggestions()).toEqual(once);
    expect(
      (
        await db.query(
          `select i.image_id, i.scan_status, i.confirmed_revision_id, o.applied_revision_id, o.applied_delta
       from annotation_changeset_images i
       left join annotation_changeset_ops o using (changeset_id, image_id)
       where i.changeset_id in ($1,$2,$3,$4,$5,$6) order by i.image_id`,
          [
            ownership.batch,
            priorUndo.batch,
            edited.batch,
            existingBatch,
            scopedBatch,
            supersededBatch,
          ],
        )
      ).rows,
    ).toEqual([
      {
        image_id: historicScan,
        scan_status: "confirmed",
        confirmed_revision_id: ownership.revision,
        applied_revision_id: ownership.revision,
        applied_delta: ownership.delta,
      },
      {
        image_id: historicReverted,
        scan_status: "reverted",
        confirmed_revision_id: null,
        applied_revision_id: priorUndo.revision,
        applied_delta: priorUndo.delta,
      },
      {
        image_id: historicEdited,
        scan_status: "confirmed",
        confirmed_revision_id: null,
        applied_revision_id: edited.revision,
        applied_delta: edited.delta,
      },
      {
        image_id: supersededEmptyScan,
        scan_status: "rejected",
        confirmed_revision_id: null,
        applied_revision_id: null,
        applied_delta: null,
      },
      {
        image_id: alreadyMigrated,
        scan_status: "pending",
        confirmed_revision_id: null,
        applied_revision_id: null,
        applied_delta: null,
      },
      {
        image_id: scoped,
        scan_status: null,
        confirmed_revision_id: null,
        applied_revision_id: null,
        applied_delta: null,
      },
    ]);
    await expect(
      db.query(
        "update annotation_changeset_images set scan_status = null where changeset_id = $1",
        [ownership.batch],
      ),
    ).rejects.toThrow("changeset_image_scan_status");
    expect(
      (
        await db.query(`select i.image_id,i.full_scan,i.scan_status,i.base_revision_id,b.frozen,o.op,o.delta,o.status
      from annotation_changeset_images i join annotation_changesets b on b.id=i.changeset_id
      left join annotation_changeset_ops o on o.image_id=i.image_id and o.changeset_id=i.changeset_id
      where b.actor='legacy-annotation-run' order by i.image_id`)
      ).rows,
    ).toEqual([
      {
        image_id: unlinkedScoped,
        full_scan: false,
        scan_status: null,
        base_revision_id: null,
        frozen: true,
        status: "pending",
        op: { type: "add", box, uncertain: true },
        delta: { before: [], after: [box] },
      },
      {
        image_id: empty,
        full_scan: true,
        scan_status: "pending",
        base_revision_id: null,
        frozen: true,
        status: null,
        op: null,
        delta: null,
      },
      {
        image_id: unannotated,
        full_scan: true,
        scan_status: "pending",
        base_revision_id: null,
        frozen: true,
        status: "pending",
        op: { type: "add", box, uncertain: true },
        delta: { before: [], after: [box] },
      },
    ]);
    expect(
      (
        await db.query(
          "select to_jsonb(j) - 'legacy_trial_config' as job, legacy_trial_config as config from training_jobs j order by id",
        )
      ).rows,
    ).toEqual(jobs.rows);
    expect(
      (
        await db.query(
          "select column_name from information_schema.columns where table_name='training_jobs' and column_name='overlay'",
        )
      ).rows,
    ).toEqual([]);
  } finally {
    await db.close();
  }
});
