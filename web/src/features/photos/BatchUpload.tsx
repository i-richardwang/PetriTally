import { useRouter } from "@tanstack/react-router";

import { createBatchPhoto } from "../../functions/photos";
import { storePhoto } from "../upload/client";
import { ImageDropZone } from "../upload/ImageDropZone";
import { usePhotosOnHand } from "../upload/usePhotosOnHand";

export function BatchUpload({ batch }: { batch: string }) {
  const router = useRouter();
  const onHand = usePhotosOnHand({
    store: async (file, onProgress, signal) => {
      const stored = await storePhoto(file, onProgress, signal);
      signal.throwIfAborted();
      await createBatchPhoto({
        data: { batch, digest: stored.digest, filename: file.name },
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
