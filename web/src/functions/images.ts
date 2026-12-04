import { createServerFn } from "@tanstack/react-start";

import { imageRefSchema } from "../domain/images/schema";
import { clearImageUnclear, markImageUnclear } from "../server/images/public";

export const createUnclearMark = createServerFn({ method: "POST" })
  .validator(imageRefSchema)
  .handler(({ data }) => markImageUnclear(data));

export const removeUnclearMark = createServerFn({ method: "POST" })
  .validator(imageRefSchema)
  .handler(({ data }) => clearImageUnclear(data));
