import { createServerFn } from "@tanstack/react-start";

import { inboxPhotoSchema } from "../domain/photos/schema";
import {
  addInboxPhoto,
  clearInboxPhotos,
  listInboxPhotos,
  removeInboxPhoto,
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
export const removePhoto = createServerFn({ method: "POST" })
  .validator(inboxPhotoSchema.pick({ digest: true }))
  .handler(async ({ data }) =>
    removeInboxPhoto((await requireAccount()).id, data.digest),
  );
export const clearPhotos = createServerFn({ method: "POST" }).handler(
  async () => clearInboxPhotos((await requireAccount()).id),
);
