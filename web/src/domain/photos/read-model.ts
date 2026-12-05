import type { InboxPhotoInput } from "./schema";

export interface InboxPhoto extends InboxPhotoInput {
  width: number;
  height: number;
  bytes: number;
  dish: boolean;
}
