import { useRouter } from "@tanstack/react-router";

import { addPhoto } from "../../functions/photos";
import { storePhoto } from "../upload/client";
import { ImageDropZone } from "../upload/ImageDropZone";
import { usePhotosOnHand } from "../upload/usePhotosOnHand";

export function InboxUpload() {
  const router = useRouter();
  const onHand = usePhotosOnHand({
    store: async (file, onProgress, signal) => {
      const stored = await storePhoto(file, onProgress, signal);
      signal.throwIfAborted();
      await addPhoto({
        data: { digest: stored.digest, filename: file.name },
      });
      void router.invalidate();
      return stored;
    },
  });

  return (
    <ImageDropZone
      photos={onHand.photos.filter((photo) => photo.state.status !== "stored")}
      onUpload={onHand.upload}
      onRemove={onHand.remove}
      disabled={false}
    />
  );
}
