import { FolderInput } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { onBenchOn } from "../../domain/experiments/culture-events";
import { pairInOrder, suggestUnit } from "../../domain/experiments/naming";
import {
  MAX_PLACED_PHOTOS_ASKED,
  type PhotoConflict,
  type PlacedPhoto,
  photoConflicts,
} from "../../domain/experiments/photos";
import type {
  PhotoSlot,
  PhotoSlots,
} from "../../domain/experiments/read-model";
import type {
  CalendarDay,
  PhotoSlotsRequest,
  UnitPhoto,
} from "../../domain/experiments/schema";
import type { PhotoBatchOverview } from "../../domain/photos/read-model";
import { getPhotoSlots, getPlacedPhotos } from "../../functions/experiments";
import { getPhotoBatchDetail, getPhotoBatches } from "../../functions/photos";
import { m } from "../../paraglide/messages";
import { formatDay } from "../../ui/Day";
import { found } from "../../ui/found";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { Alert } from "../../ui/kit/Alert";
import { Button } from "../../ui/kit/Button";
import { DropdownMenu } from "../../ui/kit/DropdownMenu";
import { Select } from "../../ui/kit/Select";
import { Tag } from "../../ui/kit/Tag";
import { ImageDropZone } from "../upload/ImageDropZone";
import {
  type PhotoOnHand,
  type StoredOnHand,
  storedOnHand,
} from "../upload/photos-on-hand";
import {
  type PhotosOnHandView,
  usePhotosOnHand,
} from "../upload/usePhotosOnHand";

export interface PhotoPlacing {
  slots: PhotoSlots;
  batches: PhotoBatchOverview[];
}

export async function readPhotoPlacing(
  request: PhotoSlotsRequest,
): Promise<PhotoPlacing> {
  const [slots, batches] = await Promise.all([
    getPhotoSlots({ data: request }),
    getPhotoBatches(),
  ]);
  return { slots: found(slots), batches };
}

type PhotoUnit = Pick<PhotoSlot, "id" | "code">;

interface ObservationPhotos {
  onHand: PhotosOnHandView;
  batches: readonly PhotoBatchOverview[];
  addBatch: (batch: string) => void;
  addingBatch: boolean;
  units: readonly PhotoUnit[];
  assigned: ReadonlySet<string>;
  conflicts: ReadonlyMap<number, PhotoConflict>;
  chosen: ReadonlyMap<number, string>;
  choose: (photo: number, unit: string | null) => void;
  fillInOrder: () => void;
  ready: UnitPhoto[];
  unmatched: number;
  vacant: number;
  checkFailed: boolean;
  recheck: () => void;
  pending: boolean;
}

export function useObservationPhotos({
  experiment,
  placing: { slots, batches },
  day,
}: {
  experiment: string;
  placing: PhotoPlacing;
  day: CalendarDay;
}): ObservationPhotos {
  const units = slots.units.filter((unit) => onBenchOn(unit.leftOn, day));
  const assigned = new Set(slots.taken);
  const placed = usePlacedPhotos(experiment);
  const onHand = usePhotosOnHand({ onStored: placed.check });
  const adding = useAsyncAction();
  const batchRead = useRef<Promise<unknown> | null>(null);
  const [choices, setChoices] = useState<Record<number, string | null>>({});
  const vacantUnits = units.filter((unit) => !assigned.has(unit.id));
  const stored = storedOnHand(onHand.photos);
  const answered = placed.of(stored.map((photo) => photo.digest));
  const conflicts = photoConflicts(stored, answered.photos);
  const free = stored.filter((photo) => !conflicts.has(photo.id));
  const chosen = matchPhotos(free, choices, vacantUnits);
  const ready = free.flatMap((photo) => {
    const unit = chosen.get(photo.id);
    return unit
      ? [{ unit, digest: photo.digest, filename: photo.filename }]
      : [];
  });
  const unmatched = free.length - ready.length;

  return {
    onHand,
    batches: batches.filter((batch) => batch.photoCount > 0),
    addBatch: (batch) => {
      if (batchRead.current !== null) return;
      batchRead.current = adding
        .run(
          async () => {
            const detail = found(
              await getPhotoBatchDetail({ data: { batch } }),
            );
            onHand.take(detail.photos);
          },
          m.observation_photos_batch_not_added(),
          { invalidate: false },
        )
        .finally(() => {
          batchRead.current = null;
        });
    },
    addingBatch: adding.busy,
    units,
    assigned,
    conflicts,
    chosen,
    choose: (photo, unit) =>
      setChoices((current) => ({ ...current, [photo]: unit })),
    fillInOrder: () => {
      const claimed = new Set(chosen.values());
      const waiting = free.filter((photo) => !chosen.has(photo.id));
      const vacant = vacantUnits
        .filter((unit) => !claimed.has(unit.id))
        .map((unit) => unit.id);
      setChoices({
        ...choices,
        ...Object.fromEntries(pairInOrder(waiting, vacant)),
      });
    },
    ready,
    unmatched,
    vacant: vacantUnits.length - ready.length,
    checkFailed: answered.failed,
    recheck: answered.retry,
    pending:
      adding.busy ||
      onHand.storing ||
      onHand.failed ||
      answered.checking ||
      answered.failed ||
      conflicts.size > 0 ||
      unmatched > 0,
  };
}

type PlacedAnswer = PlacedPhoto | null | "checking" | "failed";

/**
 * Checks which photo digests are already placed in the experiment.
 * Settled results are immutable: retries skip settled entries and failures only overwrite `"checking"`.
 */
function usePlacedPhotos(experiment: string) {
  const [answers, setAnswers] = useState<ReadonlyMap<string, PlacedAnswer>>(
    () => new Map(),
  );
  const ask = useCallback(
    (digests: readonly string[]) => {
      const settle = (
        batch: readonly string[],
        answer: (digest: string, previous?: PlacedAnswer) => PlacedAnswer,
      ) =>
        setAnswers((previous) => {
          const next = new Map(previous);
          for (const digest of batch) {
            next.set(digest, answer(digest, previous.get(digest)));
          }
          return next;
        });
      settle(digests, (_, previous) =>
        previous === undefined || previous === "failed" ? "checking" : previous,
      );
      for (
        let start = 0;
        start < digests.length;
        start += MAX_PLACED_PHOTOS_ASKED
      ) {
        const batch = digests.slice(start, start + MAX_PLACED_PHOTOS_ASKED);
        getPlacedPhotos({ data: { experiment, digests: batch } }).then(
          (placed) => {
            const found = new Map(placed.map((photo) => [photo.digest, photo]));
            settle(batch, (digest) => found.get(digest) ?? null);
          },
          () =>
            settle(batch, (_, previous) =>
              previous === "checking" ? "failed" : previous!,
            ),
        );
      }
    },
    [experiment],
  );
  const of = (digests: readonly string[]) => {
    const failed = digests.filter((digest) => answers.get(digest) === "failed");
    return {
      photos: digests.flatMap((digest) => {
        const answer = answers.get(digest);
        return typeof answer === "object" && answer !== null ? [answer] : [];
      }),
      checking: digests.some((digest) => answers.get(digest) === "checking"),
      failed: failed.length > 0,
      retry: () => ask(failed),
    };
  };
  return { check: ask, of };
}

export function ObservationPhotosField({
  photos,
  disabled,
}: {
  photos: ObservationPhotos;
  disabled: boolean;
}) {
  const { onHand, units, assigned, conflicts, chosen } = photos;
  return (
    <>
      {photos.batches.length > 0 ? (
        <div className="flex justify-end">
          <DropdownMenu
            align="end"
            disabled={disabled || photos.addingBatch}
            items={photos.batches.map((batch) => ({
              key: batch.id,
              label: m.observation_photos_batch_item({
                batch: batch.name,
                count: batch.photoCount,
              }),
              onClick: () => photos.addBatch(batch.id),
            }))}
          >
            <Button
              size="small"
              icon={FolderInput}
              loading={photos.addingBatch}
            >
              {m.observation_photos_from_batch()}
            </Button>
          </DropdownMenu>
        </div>
      ) : null}
      <ImageDropZone
        photos={onHand.photos}
        onUpload={onHand.upload}
        onRemove={onHand.remove}
        disabled={disabled}
        annotate={(photo) => {
          const conflict = conflicts.get(photo.id);
          if (conflict) return <ConflictTag conflict={conflict} />;
          return (
            <UnitChoice
              photo={photo}
              units={units}
              unavailable={
                new Set([
                  ...assigned,
                  ...[...chosen]
                    .filter(([id]) => id !== photo.id)
                    .map(([, unit]) => unit),
                ])
              }
              value={chosen.get(photo.id) ?? null}
              disabled={disabled}
              onChange={(unit) => photos.choose(photo.id, unit)}
            />
          );
        }}
      />
      {photos.checkFailed ? (
        <Alert
          type="error"
          title={m.observation_photos_check_failed()}
          action={
            <Button size="small" disabled={disabled} onClick={photos.recheck}>
              {m.retry_action()}
            </Button>
          }
        />
      ) : null}
      {photos.conflicts.size > 0 ? (
        <Alert
          type="warning"
          title={m.observation_photos_conflicting({
            count: photos.conflicts.size,
          })}
        />
      ) : null}
      {photos.unmatched > 0 ? (
        <Alert
          type="warning"
          title={m.observation_photos_remaining({ count: photos.unmatched })}
          action={
            <Button
              size="small"
              disabled={disabled || photos.vacant <= 0}
              onClick={photos.fillInOrder}
            >
              {m.observation_photos_fill_in_order()}
            </Button>
          }
        />
      ) : null}
    </>
  );
}

function matchPhotos(
  free: readonly StoredOnHand[],
  choices: Readonly<Record<number, string | null>>,
  vacantUnits: readonly PhotoUnit[],
): Map<number, string> {
  const claimed = new Set(free.flatMap((photo) => choices[photo.id] ?? []));
  const codes = vacantUnits.map((unit) => unit.code);
  const matched = new Map<number, string>();
  for (const photo of free) {
    if (photo.id in choices) {
      const unit = choices[photo.id];
      if (unit && vacantUnits.some((item) => item.id === unit)) {
        matched.set(photo.id, unit);
      }
      continue;
    }
    const code = suggestUnit(photo.filename, codes);
    const unit = vacantUnits.find((item) => item.code === code);
    if (!unit || claimed.has(unit.id)) continue;
    claimed.add(unit.id);
    matched.set(photo.id, unit.id);
  }
  return matched;
}

function ConflictTag({ conflict }: { conflict: PhotoConflict }) {
  return (
    <Tag color="warning" size="small">
      {conflict.kind === "placed"
        ? m.observation_photos_placed({
            unit: conflict.placed.unit,
            day: formatDay(conflict.placed.observedOn),
          })
        : m.observation_photos_repeated({ file: conflict.filename })}
    </Tag>
  );
}

function UnitChoice({
  photo,
  units,
  unavailable,
  value,
  disabled,
  onChange,
}: {
  photo: PhotoOnHand;
  units: readonly PhotoUnit[];
  unavailable: ReadonlySet<string>;
  value: string | null;
  disabled: boolean;
  onChange: (unit: string | null) => void;
}) {
  if (photo.state.status !== "stored") return null;
  return (
    <Select
      aria-label={m.observation_photos_unit_label({ file: photo.filename })}
      className="w-28 mobile:w-44"
      size="small"
      variant="filled"
      allowClear
      disabled={disabled}
      placeholder={m.observation_photos_unmatched()}
      options={units.map((unit) => ({
        label: unit.code,
        value: unit.id,
        disabled: unavailable.has(unit.id),
      }))}
      value={value}
      onChange={onChange}
    />
  );
}
