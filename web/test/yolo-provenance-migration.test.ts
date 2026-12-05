import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import postgres from "postgres";

import journal from "../drizzle/meta/_journal.json";
import { detectionResultSchema } from "../src/domain/detection/schema";
import { modelVersionSchema } from "../src/domain/models/schema";
import { YOLO26N_WHOLE_RECIPE } from "../src/domain/training/recipes";
import { addModelSamples, setSampleSplit } from "../src/server/corpus/samples";
import { connect } from "../src/server/infra/db/connection";

async function verifyUpgrade(url: string, populated: boolean) {
  const connection = await connect(url);
  const db = connection.db;
  const run = async (text: string) => db.execute(sql.raw(text));
  const migration = journal.entries[25]!;
  const image = "a".repeat(64),
    future = "b".repeat(64),
    digest = "d".repeat(64);
  const exp = crypto.randomUUID(),
    annotationRun = crypto.randomUUID();
  const producer = {
    modelVersionId: "traditional-v1",
    artifactDigest: digest,
    runtime: { fingerprint: image },
  };
  const outcome = {
    schemaVersion: 1 as const,
    image: { digest: image, width: 10, height: 10 },
    producer,
    instances: [
      {
        id: "one",
        class: "seed",
        bbox: { x: 1, y: 2, width: 3, height: 4 },
        score: 0.8,
      },
    ],
  };
  const recipe = YOLO26N_WHOLE_RECIPE;
  try {
    for (const { tag } of journal.entries.slice(0, migration.idx))
      for (const statement of (
        await Bun.file(`drizzle/${tag}.sql`).text()
      ).split("--> statement-breakpoint"))
        if (statement.trim()) await run(statement);
    if (populated) {
      const corpus = {
        description: "Field trial",
        snapshotId: null,
        fingerprint: null,
        trainDigests: [future],
      };
      const artifact = {
        kind: "ultralytics",
        digest,
        weights: { digest, bytes: 123 },
        inference: {
          mode: "whole_image",
          confidence: 0.4,
          imageSize: 768,
          maxDetections: 300,
          endToEnd: false,
        },
        validation: {
          precision: 0,
          recall: 0,
          map50: 0,
          map50To95: 0,
          fitness: 0,
        },
        training: recipe,
      };
      const source = {
        kind: "import",
        bundleDigest: image,
        provenance: {
          dataset: corpus,
          selectedEpoch: 1,
          codeRevision: null,
          effectiveParameters: {},
          evaluation: {
            description: "Trial",
            calibration: "Confidence",
            metrics: {},
          },
        },
      };
      const oldOutcome = {
        ...outcome,
        producer: {
          ...producer,
          runtime: { ...producer.runtime, adapter: "traditional" },
        },
        quality: { status: "ok", warnings: [] },
        diagnostics: { metrics: { focus: 1 } },
      };
      for (const statement of [
        "insert into models(id,name,classes,counted_classes,area,annotation) values ('m','Model','[\"seed\"]','[\"seed\"]','image','{}')",
        `insert into images(id,width,height,bytes,received_at) values ('${image}',10,10,1,now())`,
        `insert into model_versions(id,model_id,created_at,classes,source,artifact) values ('traditional-v1','m',now(),'["seed"]','{"kind":"builtin","definition":"traditional-v1"}','{"kind":"traditional","digest":"${digest}"}')`,
        "update models set current_version_id='traditional-v1'",
        `insert into experiments(id,name,model_id,inoculated_on,created_at,archived_at,pinned_version_id,plant_material,explant_type,base_medium,notes) values ('${exp}','Archived','m','2026-01-01',now(),now(),'traditional-v1','','','','')`,
        `insert into inference_tasks(image_id,model_version_id,status,created_at,available_at) values ('${image}','traditional-v1','queued',now(),now())`,
        `insert into inference_outcomes(image_id,model_version_id,recorded_at,document) values ('${image}','traditional-v1',now(),'${JSON.stringify(oldOutcome)}')`,
        `insert into model_versions(id,model_id,created_at,classes,source,artifact,weights_key,selected_epoch) values ('yolo','m',now(),'["seed"]','${JSON.stringify(source)}','${JSON.stringify(artifact)}','existing/object-key',1)`,
        "insert into dataset_snapshots(id,model_id,created_at,classes,area) values ('snapshot','m',now(),'[\"seed\"]','image')",
        `insert into dataset_snapshot_images(snapshot_id,model_id,image_id,split,annotation) values ('snapshot','m','${image}','train','{"image":{"digest":"${image}"}}')`,
        `insert into training_records(id,model_id,created_at,recipe,dataset_snapshot_id) values ('managed','m',now(),'${JSON.stringify(recipe)}','snapshot')`,
        "insert into training_jobs(id,model_id,dataset_snapshot_id,attempt,status) values ('managed','m','snapshot',1,'paused')",
        "insert into training_attempts(run_id,attempt,worker_id,started_at,finished_at,outcome) values ('managed',1,'worker',now(),now(),'paused')",
        "insert into training_epochs(run_id,attempt,epoch,fitness,recorded_at) values ('managed',1,1,0.8,now()),('managed',2,1,0.5,now())",
        `insert into annotation_runs(id,image_id,model_id,definition,status,completed,total,created_at,updated_at) values ('${annotationRun}','${image}','m','{"config":{"rules":"Box every seed","halo":4}}','running',0,1,now(),now())`,
      ])
        await run(statement);
    }
    for (const statement of (
      await Bun.file(`drizzle/${migration.tag}.sql`).text()
    ).split("--> statement-breakpoint"))
      if (statement.trim()) await run(statement);
    const { installBuiltinModels, toModelVersion } =
      await import("../src/server/models/registry");
    await installBuiltinModels(db);
    const {
      models,
      modelVersions,
      inferenceOutcomes,
      trainingRecords,
      trainingRecordTrainImages,
      trainingEpochs,
      annotationRuns,
      experiments,
      inferenceTasks,
    } = await import("../src/server/infra/db/schema");
    const seeded = await db.select().from(models);
    expect(
      seeded.find((m) => m.id === "seed-detector")?.currentVersionId,
    ).toBeNull();
    const versions = await db.select().from(modelVersions);
    if (!populated) {
      expect(versions).toEqual([]);
      return;
    }
    expect(seeded.find((m) => m.id === "m")?.currentVersionId).toBe("yolo");
    const retired = versions.find((v) => v.id === "traditional-v1")!;
    expect(retired).toMatchObject({
      artifact: null,
      weightsKey: null,
      trainingRecordId: null,
    });
    expect(modelVersionSchema.parse(toModelVersion(retired)).source.kind).toBe(
      "retired",
    );
    expect(await db.select().from(experiments)).toMatchObject([
      { pinnedVersionId: "traditional-v1", archivedAt: expect.any(Date) },
    ]);
    expect(await db.select().from(inferenceTasks)).toMatchObject([
      { status: "failed" },
    ]);
    const [reading] = await db.select().from(inferenceOutcomes);
    expect(detectionResultSchema.parse(reading!.document)).toEqual(outcome);
    expect(reading!.tally).toEqual({ seed: 1 });
    const yolo = versions.find((v) => v.id === "yolo")!;
    expect(toModelVersion(yolo).artifact?.inference.area).toBe("image");
    expect(yolo).toMatchObject({
      weightsKey: "existing/object-key",
      selectedEpoch: 1,
      artifact: { digest, legacyDigest: true },
    });
    const records = await db.select().from(trainingRecords);
    expect(records.find((r) => r.id === yolo.trainingRecordId)).toMatchObject({
      kind: "offline",
      trainMembershipKnown: true,
      recipe,
    });
    expect(records.find((r) => r.id === "managed")).toMatchObject({
      kind: "managed",
      snapshotId: "snapshot",
      trainMembershipKnown: true,
      recipe,
    });
    expect(await db.select().from(trainingRecordTrainImages)).toEqual([
      { recordId: yolo.trainingRecordId!, modelId: "m", imageId: future },
    ]);
    expect(await db.select().from(trainingEpochs)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ runId: "managed", attempt: 1, fitness: 0.8 }),
        expect.objectContaining({ runId: "managed", attempt: 2, fitness: 0.5 }),
      ]),
    );
    await expect(
      run(
        "update training_jobs set status='succeeded',model_version_id='yolo' where id='managed'",
      ),
    ).rejects.toThrow();
    const config = (await db.select().from(annotationRuns))[0]?.definition
      .config;
    expect(config).toMatchObject({ instructions: "Box every seed", halo: 4 });
    expect(config).not.toHaveProperty("rules");
    await expect(
      run("update models set current_version_id='traditional-v1' where id='m'"),
    ).rejects.toThrow();
    await run(
      `insert into images(id,width,height,bytes,received_at) values ('${future}',10,10,1,now())`,
    );
    await addModelSamples(
      { model: "m", images: [{ digest: future, filename: "later.jpg" }] },
      db,
    );
    await expect(
      setSampleSplit({ model: "m", digest: future, split: "val" }, db),
    ).rejects.toThrow(/training/);
  } finally {
    await connection.close();
  }
}

for (const populated of [false, true]) {
  const condition = populated
    ? "a populated 0024 database"
    : "a fresh database";
  test(`0025 upgrades ${condition} in PGlite`, () =>
    verifyUpgrade("pglite://", populated));
  const url = process.env.SEEDBUDDY_TEST_DATABASE_URL;
  test.skipIf(!url)(`0025 upgrades ${condition} in PostgreSQL`, async () => {
    const name = `wave2_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = postgres(url!, { max: 1, onnotice: () => {} });
    try {
      await admin`create database ${admin(name)}`;
      try {
        const target = new URL(url!);
        target.pathname = `/${name}`;
        await verifyUpgrade(target.href, populated);
      } finally {
        await admin`drop database ${admin(name)}`;
      }
    } finally {
      await admin.end();
    }
  });
}
