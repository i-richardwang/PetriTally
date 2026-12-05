# Records, models and sample corpora

See [Readings](readings.md) for count precedence, baselines, exclusions, and summaries.

## Terms

- **Reading**: Count for a `(unit, observation)` cell from manual entry, confirmed annotation, or effective-version detection.
- **Worker**: Enrolled compute machine—**shared** (admin-enrolled, available to all) or **personal** (account-enrolled, cascade-deleted with the account).
- **API key scopes**: `Corpus transfer`, `Experiment records`, `Image annotation`.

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

A model’s corpus contains one sample per canonical image digest. The sample stores its filename, addition time and train or validation split. Uploads and photographs from linked experiments share this corpus. Unconfirmed samples queue detection when the model has a current version. Tags group samples within a model. Tag names are case-insensitively unique within their model. A tag may have the same name as its model ID. Renaming or deleting a tag preserves its samples.

Training freezes the confirmed annotations in the whole corpus or the union of selected tags. A snapshot deterministically assigns splits to any unassigned members and requires at least one image in each split. Once a model has trained on an image in a snapshot, that image stays in the training split even after removal and reimport. Each run retains its scope label even when another tag selection produces the same snapshot.

The live benchmark starts with confirmed validation samples. It excludes every image identified as training input for either compared version, using managed snapshots, imported training digest lists and imported snapshot IDs that resolve to a local snapshot of the same model. An explicit empty training list establishes known membership. An import with neither a list nor a matching snapshot has unknown overlap. Accuracy uses the remaining images read by both versions.

## Corpus transfer

The corpus manifest is the interchange format for a whole model corpus or one tag. The manifest identifies its model in `model.id`. Its required `tag` field holds either `null` for the full corpus or a tag name on that model. Import requires compatible classes in the same order, all referenced blobs and compatible canonical annotations. Repeated imports preserve filenames, splits and existing reviews. Import adds unclear marks and ignores detections. A tagged manifest attaches all its images to the specified tag. A full-corpus import preserves tag memberships.

A transfer supports up to 10,000 images, 16 MiB of manifest JSON and 64 MiB per canonical image. A ZIP starts with `corpora/<model>/corpus.json` for a full corpus or `corpora/<model>/tags/<stem>.json` for a subset. Canonical image blobs follow under `blobs/<xx>/<sha256>`. The local data root uses the same paths.

Both tools percent-encode the UTF-8 tag name, leaving ASCII letters, digits and `-_.!~*'()` unchanged. If the encoded name plus `.json` exceeds 200 ASCII bytes, keep the first 160 encoded characters, discard any incomplete trailing percent escape, then append a hyphen and the first 16 lowercase hex digits of the SHA-256 of the original UTF-8 name. The full-corpus download is `<model>.zip`. For a tag download, apply the same stem rule to `<model>-<tag>` and append `.zip`. The manifest carries the original tag name.
