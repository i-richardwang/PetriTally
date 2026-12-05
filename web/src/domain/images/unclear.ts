import { z } from "zod";

import { imageDigestSchema } from "./schema";

// Unclear marks attach to the canonical image (not experiment/observation/model); model corpora still train on them.

/** `marked` is false when the image was already marked. */
export const unclearMarkedSchema = z.strictObject({
  digest: imageDigestSchema,
  marked: z.boolean(),
});

export type UnclearMarked = z.infer<typeof unclearMarkedSchema>;

/** `cleared` is false when the image was not marked. */
export const unclearClearedSchema = z.strictObject({
  digest: imageDigestSchema,
  cleared: z.boolean(),
});

export type UnclearCleared = z.infer<typeof unclearClearedSchema>;
