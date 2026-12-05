import { useEffect, useState } from "react";

import type { InboxPhoto } from "../../domain/photos/read-model";
import { getInboxPhotos } from "../../functions/photos";
import { m } from "../../paraglide/messages";
import { Button } from "../../ui/kit/Button";
import { DropdownMenu } from "../../ui/kit/DropdownMenu";
import type { PhotosOnHandView } from "../upload/usePhotosOnHand";

export function InboxPicker({
  inbox,
  onHand,
  disabled,
  multiple = true,
}: {
  inbox: InboxPhoto[];
  onHand: PhotosOnHandView;
  disabled: boolean;
  multiple?: boolean;
}) {
  const held = new Set(
    onHand.photos.flatMap((p) =>
      p.state.status === "stored" ? [p.state.digest] : [],
    ),
  );
  const waiting = inbox.filter((p) => !held.has(p.digest));
  if (!waiting.length) return null;
  const items = [
    ...(multiple && waiting.length > 1
      ? [
          {
            key: "__all__",
            label: m.inbox_take_all({ count: waiting.length }),
            onClick: () => onHand.take(waiting),
          },
        ]
      : []),
    ...waiting.map((photo) => ({
      key: photo.digest,
      label: photo.filename,
      onClick: () => onHand.take([photo]),
    })),
  ];
  return (
    <DropdownMenu disabled={disabled} items={items}>
      <Button size="small">{m.inbox_choose()}</Button>
    </DropdownMenu>
  );
}

export function LoadInboxPicker({
  onHand,
  disabled,
  multiple = true,
}: {
  onHand: PhotosOnHandView;
  disabled: boolean;
  multiple?: boolean;
}) {
  const [inbox, setInbox] = useState<InboxPhoto[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getInboxPhotos().then(
      (rows) => {
        if (active) {
          setInbox(rows);
          setFailed(false);
        }
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  if (failed)
    return (
      <Button onClick={() => setAttempt(attempt + 1)}>{m.inbox_retry()}</Button>
    );
  return (
    <InboxPicker
      inbox={inbox}
      onHand={onHand}
      disabled={disabled}
      multiple={multiple}
    />
  );
}
