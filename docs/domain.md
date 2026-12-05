# Records, models and datasets

See [Readings](readings.md) for count precedence, baselines, exclusions, and summaries.

## Terms

- **Reading**: Count for a `(unit, observation)` cell from manual entry, confirmed annotation, or effective-version detection.
- **Worker**: Enrolled compute machine—**shared** (admin-enrolled, available to all) or **personal** (account-enrolled, cascade-deleted with the account).
- **API key scopes**: `Dataset transfer`, `Experiment records`, `Image annotation`.

## Experimental design

- **Experiment**: Case-insensitively unique name, protocol metadata, inoculation date, a `countsUnclear` flag, and one recognition model shared by all observations.
- **Treatment & unit**: At least one treatment and one unit per treatment; unit codes are unique per experiment. Renaming or moving a unit preserves its ID and history.
- **Observation & photo**: At most one observation per experiment per day (never before inoculation) and at most one canonical photo per `(unit, observation)`. Source filename is traceability metadata only; replacing/unmatching keeps the canonical image and annotations.
- **Lifetime invariants**:
  - Photos, manual counts, and culture events block deletion of their unit, observation, treatment, or experiment. Deleting an eligible treatment deletes its units.
  - Inoculation and observation date edits must preserve event lifetimes.
  - Terminal culture events (`discarded`, `harvested`, `missing`) occur at most once per unit with no subsequent records.
  - Custom rate baselines do not block observation deletion; deleting the named observation resets affected units to the first observation.
  - The first observation fixes the experiment’s model. An empty experiment can change models, clearing any previous version pin. Each observation keeps its own counted classes.

## Photo batches

Owner-private staging batches (inaccessible even to admins; cascade-deleted with the account). Assigning a photo to an experiment removes it from all waiting batches across owners and auto-deletes any batch emptied by placement (manually emptying keeps the batch).

## Models and versions

- Model IDs are unique; classes (≤6) are fixed at creation (only built-in releases append classes via migration). Versions, experiments, reviews, datasets, and runs block model deletion.
- Built-in `seed-detector` defaults to `area: "dish"` and `countedClasses: ["ungerminated", "germinated", "dead"]`; new models default to `area: "image"` and all classes.
- **Freezing rule**: Settings changes apply only to future artifacts—existing observations, AI runs, training snapshots, and trained versions (`inference.mode`) keep their frozen settings. Missing dish detection falls back to full-image coverage (logged).
- **Version selection**: Training publishes candidates without auto-selecting them; comparison scores held-out validation images read by both versions. Switching versions queues detections and reuses existing ones when switching back; experiments with a pin retain their selected version. Archiving captures the current default if available and preserves existing pins. Reopening retains the pin. Clearing it resumes following the default.

## Dataset transfer

- **Import rules**: Target model must declare the manifest's classes in the same order (trailing extra classes allowed). Requires all referenced images, a unique filename-safe dataset name, and no existing canonical annotations for those `(image, model)` pairs. Import adds `unclear` marks without clearing existing ones and ignores detections.
- **Limits**: Max 10,000 images, 16 MiB manifest JSON, 64 MiB per canonical image; ZIP archives match the `seedctl` data-root layout (`blobs/<xx>/<sha256>` + `datasets/<name>.json`).
- Only completely reviewed images enter training snapshots and YOLO exports; removing an image from a dataset preserves its review and frozen snapshots.
