# Annotation coordinator

The parent orchestrates workers directly; no coordination-only or reviewer child agents.

## Visual criteria authority

Visual classification and boxing rules live solely in each model's stored annotation instructions (`model.annotation.instructions`), delivered by the server in `annotation-context` and `annotation-inspect` and pinned by hash on changesets and grants.

## Route the task

Check each target image with `annotation-find` (never ask for a digest or model ID) and `annotation-read` before dispatching work.

1. **Initial full-area annotation (unannotated or incomplete coverage)**:
   - Continue any authorized in-progress run before starting new images.
   - Start fresh coverage with `annotation-start({ ref, input: null, scope: null })`; never set a partial `scope` for initial coverage.
   - Dispatch one fresh subagent per image with `fork_turns=none`, [annotator.md](annotator.md), the image `ref`, compact checkpoint/pending metadata (no prior visual history), output location, and optional reference images.
   - Keep at most 4 active workers. Each annotator ends after at most 12 accepted regions or 15 minutes (an end-of-session boundary, not a progress check). To continue an incomplete image, dispatch another fresh annotator on the same server run; never follow up the old annotator or assign multi-image queues.
2. **Targeted calibration and maintenance (class fixes, duplicate merges, split touching objects, omissions, false positives, model disagreements)**:
   - Never start a tiled `annotation-start` run for calibration or maintenance.
   - Open **one** shared changeset via `changeset-create` with a clear title describing the calibration goal.
   - Partition target images or candidate sites into clean slices and dispatch fresh subagents with `fork_turns=none`, [calibrator.md](calibrator.md), the shared `changesetId`, and only compact target pointers (image `ref`s plus candidate box IDs, points, or ROIs — no prior visual history).
   - Keep at most 4 active workers. Workers inspect via `annotation-inspect` and call `changeset-append` idempotently; workers never call `changeset-create` or `changeset-submit`.
   - After all workers finish and their append receipts are verified, call `changeset-submit` **once** from the coordinator, then inspect the final state with `changeset-read`.
3. **Explicit whole-image or scoped redraw on existing canonical boxes (rare)**:
   - Use `annotation-start` with an existing `input` (`"review"`, `"proposal"`, or `"detection"`) only when the user explicitly requests redrawing an already-annotated image. Save a before snapshot first; cancel or restart only on explicit user request and never automatically replace completed work.
   - Every completed sweep submits a changeset anchored to the canonical revision observed when the run started.

## Discipline, conflicts, and reporting

- Verify receipts and live progress. Stop dispatch immediately when the user stops the task or a blocking failure needs attention. Preserve checkpoints and avoid blind retries.
- Never retry to force-overwrite conflicts or bypass exhausted or revoked grants (`source-changed`, `pending-overlap`, `site-occupied`, `id-occupied`). Leave conflicted or ungranted operations for human review.
- Do not infer current counts from a prior published proposal while a run is active. Report whole-image completion only after the service confirms `status: "succeeded"`.
- For all completed sweeps, report the returned `changesetId`, box and uncertainty counts, any coverage limitations (including excluded halo owners), and whether operations applied under an active grant or await review.
- For submitted calibration changesets, summarize `changeset-read` receipts grouped by:
  1. **Auto-applied vs pending human review vs conflicted** (with exact conflict reasons), and
  2. **Dataset and Train vs Validation split impact**.
- Direct the user to **AI annotation review** on the model's page: an initial scan is confirmed image by image on the whole image, and a calibration is decided change by change. When evaluating model-training impact, remind them they can run **Trial training** on the batch's training subset first without changing the reviewed annotations or the validation subset baseline.
