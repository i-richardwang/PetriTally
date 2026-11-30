import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { grantSchema, scopeSchema } from "../domain/annotation/changesets";
import { resourceIdSchema } from "../domain/identifiers/schema";
import { boundingRectangle, sourcePixel } from "../domain/images/geometry";
import { classNameSchema } from "../domain/models/classes";
import { inspectRegion } from "../server/annotation-runs/public";
import {
  changesetDetail,
  createGrant,
  decideChanges,
  listChangesets,
  modelGrants,
  readChangesetOp,
  revokeGrant,
} from "../server/annotations/public";
import { snapshot } from "../server/infra/db/client";
import { requireModel } from "../server/models/public";
import { requireAccount } from "./access";

export const getChangesets = createServerFn({ method: "GET" })
  .validator(
    z.strictObject({ modelId: resourceIdSchema, id: z.uuid().optional() }),
  )
  .handler(async ({ data }) => {
    await requireAccount();
    return snapshot(async (db) => {
      const list = await listChangesets(data.modelId, db);
      const selected = list.find((b) => b.id === data.id) ?? list[0];
      return {
        list,
        grants: await modelGrants(data.modelId, db),
        classes: (await requireModel(data.modelId, db)).classes,
        detail: selected ? await changesetDetail(selected.id, db) : null,
      };
    });
  });
export const updateChangeset = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({
      id: z.uuid(),
      kind: z.enum(["apply", "reject", "revert"]),
      scope: scopeSchema.optional(),
      ids: z.array(z.uuid()).optional(),
      reclassify: classNameSchema.optional(),
    }),
  )
  .handler(async ({ data }) =>
    decideChanges(data.id, (await requireAccount()).id, data),
  );
export const createAnnotationGrant = createServerFn({ method: "POST" })
  .validator(grantSchema)
  .handler(async ({ data }) => createGrant(data, (await requireAccount()).id));
export const removeAnnotationGrant = createServerFn({ method: "POST" })
  .validator(z.uuid())
  .handler(async ({ data }) => {
    await requireAccount();
    await revokeGrant(data);
  });
export const getSpotCrop = createServerFn({ method: "GET" })
  .validator(z.strictObject({ id: z.uuid(), opId: z.uuid() }))
  .handler(async ({ data }) => {
    await requireAccount();
    const row = await readChangesetOp(data.id, data.opId);
    const { op, delta } = row;
    const regions = [...delta.before, ...delta.after].map((b) => b.bbox);
    if (op.type === "flag") {
      if (op.roi) regions.push(op.roi);
      if (op.point) regions.push(sourcePixel(op.point));
    }
    const roi = boundingRectangle(regions);
    const { before, after } = await inspectRegion(
      { modelId: row.modelId, digest: row.imageId },
      { roi },
      {
        delta,
        recorded: row.recorded,
        anchor: op.type === "flag" ? roi : undefined,
      },
    );
    return {
      before: before.toString("base64"),
      after: after.toString("base64"),
    };
  });
