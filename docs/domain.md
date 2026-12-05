# Records, models and sample corpora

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

- Model IDs are unique; classes (≤6) are fixed at creation (only built-in releases append classes via migration). Versions, experiments, reviews, samples, and runs block model deletion.
- Built-in `seed-detector` defaults to `area: "dish"` and `countedClasses: ["ungerminated", "germinated", "dead"]`; new models default to `area: "image"` and all classes.
- **Freezing rule**: Settings changes apply only to future artifacts—existing observations, AI runs, training snapshots, and trained versions (`inference.mode`) keep their frozen settings. Missing dish detection falls back to full-image coverage (logged).
- **Version selection**: Training publishes candidates without auto-selecting them; comparison scores held-out validation images read by both versions. Switching versions queues detections and reuses existing ones when switching back; experiments with a pin retain their selected version. Archiving captures the current default if available and preserves existing pins. An experiment archived without a version stays versionless when a default is later activated. Reopening retains any existing pin. Clear the pin on an active experiment to follow the default.

## Model samples and validation

Each model owns one sample for each canonical image digest. A sample records the original filename, addition time and split. Local uploads and photos from a linked experiment enter the same corpus. Unconfirmed corpus samples queue pre-detection when the model has an active version. Tags are optional, have unique case-insensitive names within the model, and can be renamed or deleted independently of samples. The model ID is reserved for full-corpus transfers.

Training freezes confirmed annotations for all samples or the union of selected tags. The first snapshot assigns deterministic train and validation splits to unassigned members. Each snapshot needs both splits. Once a snapshot uses an image for training, that model can never use it for validation, including after removal and reimport. Review edits affect future snapshots. The live benchmark uses confirmed validation samples and excludes images recorded in either version’s training snapshot split or imported training digest list. Comparisons flag unknown overlap when an imported version lacks this list.

## Dataset transfer

The dataset manifest is the interchange format for a whole model corpus or one tag. A model ID resolves first. A case-insensitive tag name must identify a single model. Import requires compatible classes in the same order, all referenced blobs and compatible canonical annotations. Repeated imports preserve filenames, splits and existing reviews. Import adds unclear marks and ignores detections. A manifest named differently from its model assigns all its images to that tag.

Limits are 10,000 images, 16 MiB manifest JSON and 64 MiB per canonical image. ZIP archives match the local data-root layout with blobs under `blobs/<xx>/<sha256>` and the manifest under `datasets/<encoded-name>.json`.
