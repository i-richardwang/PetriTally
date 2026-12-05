import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { MAX_DATASET_IMAGES } from "../../../domain/corpus/limits";
import { Route as ArchiveRoute } from "../../../routes/models.$model.archive";
import { createModelTag } from "../../corpus/public";
import { database } from "../../infra/db/client";
import { createModel } from "../../models/public";
import { serveDatasetImport, serveDatasetManifest } from "./dataset-transfer";

function request(
  model: string,
  classes: string[],
  dataset = "Transfer-refusal",
) {
  const body = JSON.stringify({
    schemaVersion: 1,
    dataset,
    model: { id: model, classes, area: "image" },
    images: [],
  });
  return new Request("http://localhost/transfer", {
    method: "PUT",
    headers: {
      "content-length": String(new TextEncoder().encode(body).byteLength),
    },
    body,
  });
}

test("transfer retains string refusals and 409 for invalid imports, with 404 for an unknown model", async () => {
  const model = await createModel({
    id: "transfer-refusal-model",
    name: "Transfer refusal model",
    classes: ["seed"],
  });
  const conflict = await serveDatasetImport(
    "Transfer-refusal",
    request(model.id, ["other"]),
  );
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({
    error: expect.stringContaining("has classes"),
  });
  const missing = await serveDatasetImport(
    "Transfer-refusal",
    request("unknown-transfer-model", ["seed"]),
  );
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({
    error: "Unknown model: unknown-transfer-model",
  });
});

test("transfer resolves model ids first and requires a unique tag across models", async () => {
  const ids = ["transfer-alpha", "transfer-beta"];
  for (const id of ids) {
    await createModel({ id, name: id, classes: ["seed"] });
    expect(
      (await serveDatasetImport("Spring 2", request(id, ["seed"], "Spring 2")))
        .status,
    ).toBe(201);
  }
  expect((await serveDatasetManifest("spring 2")).status).toBe(409);
  expect(
    (
      await serveDatasetImport(
        "SPRING 2",
        request(ids[0]!, ["seed"], "SPRING 2"),
      )
    ).status,
  ).toBe(409);
  await createModelTag({ model: ids[1]!, name: ids[0]! });
  const full = await serveDatasetManifest(ids[0]!);
  expect(await full.json()).toMatchObject({
    dataset: ids[0],
    model: { id: ids[0] },
  });
  for (let n = 0; n < 2; n++)
    expect(
      (await serveDatasetImport(ids[0]!, request(ids[0]!, ["seed"], ids[0]!)))
        .status,
    ).toBe(201);
});

test("both export endpoints refuse an oversized model corpus before streaming", async () => {
  const model = "oversize-export";
  await createModel({ id: model, name: model, classes: ["seed"] });
  const db = await database();
  await db.execute(sql`with stored as (
    insert into images(id,width,height,bytes,received_at)
    select 'fab1'||lpad(to_hex(n),60,'0'),1,1,1,now() from generate_series(1,${MAX_DATASET_IMAGES + 1}::int) n returning id
  ) insert into model_samples(model_id,image_id,filename,added_at) select ${model},id,'test.avif',now() from stored`);
  const transfer = await serveDatasetManifest(model);
  expect(transfer.status).toBe(422);
  const message = `Dataset manifest exceeds ${MAX_DATASET_IMAGES} images`;
  expect(await transfer.json()).toEqual({ error: message });
  const handlers = ArchiveRoute.options.server?.handlers as {
    GET: (context: {
      params: { model: string };
      request: Request;
    }) => Promise<Response>;
  };
  const zip = await handlers.GET({
    params: { model },
    request: new Request(`http://localhost/models/${model}/archive`),
  });
  expect(zip.status).toBe(422);
  expect(await zip.text()).toBe(message);
});
