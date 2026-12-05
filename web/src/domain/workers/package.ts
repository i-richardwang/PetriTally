import { z } from "zod";

import { sha256Schema } from "../identifiers/schema";

export const HOST_PROTOCOL = 2;

export const workerPackageSchema = z.strictObject({
  id: sha256Schema,
  filename: z.string().regex(/^seedctl-[^/\\]+\.whl$/),
  digest: sha256Schema,
  hostProtocol: z.int().positive(),
  python: z.string().regex(/^3\.\d+\.\d+$/),
  requirements: z.string().regex(/\S/),
});
export type WorkerPackageDescription = z.infer<typeof workerPackageSchema>;
