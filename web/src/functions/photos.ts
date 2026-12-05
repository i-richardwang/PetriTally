import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { inboxPhotoSchema } from "../domain/photos/schema";
import {
  addInboxPhoto,
  listInboxPhotos,
  removeInboxPhotos,
} from "../server/photos/public";
import { requireAccount } from "./access";

export const getInboxPhotos = createServerFn({ method: "GET" }).handler(
  async () => listInboxPhotos((await requireAccount()).id),
);
export const addPhoto = createServerFn({ method: "POST" })
  .validator(inboxPhotoSchema)
  .handler(async ({ data }) =>
    addInboxPhoto((await requireAccount()).id, data),
  );
export const removePhotos = createServerFn({ method: "POST" })
  .validator(
    z.strictObject({ digests: z.array(inboxPhotoSchema.shape.digest).min(1) }),
  )
  .handler(async ({ data }) =>
    removeInboxPhotos((await requireAccount()).id, data.digests),
  );
