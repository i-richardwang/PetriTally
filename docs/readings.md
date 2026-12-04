# Readings

Rules for per-unit counts, exclusions, germination rates, treatment summaries, and Excel exports. `web/src/domain/experiments/analysis.ts:unitAnalysis` is the single source of truth shared by the UI, summaries, Agent API, and workbook export.

## Classes and observations

- Built-in `seed-detector` classifies each visible seed into one of four states: `germinated` (radicle/shoot broke coat; stays germinated), `empty` (no embryo), `dead` (dead embryo), `ungerminated` (intact). Seeds occluded by grown seedlings are left unboxed.
- A model version may detect a prefix subset of its model's classes (e.g., `traditional-v1` detects only `ungerminated`); unfound classes read as `0` and are flagged as `unfound` / `detectionUnfound` on detection-sourced readings.
- Observations select a model and `countedClasses` (≥1 class). Changing `countedClasses` recounts existing stored tallies without re-running inference. Typical germination design: Day 0 counts `["ungerminated", "germinated", "dead"]` (excluding `empty`); later days count `["germinated"]`.

## Precedence

Each `(unit, observation)` cell holds at most one photo and one manual tally:
1. **Manual tally** (highest precedence when complete): must supply every class in `countedClasses`. Unlike photo tallies (omitted = `0`), an omitted manual class is unanswered—if `countedClasses` later expands beyond the manual tally, the cell falls back to its photo or becomes empty.
2. **Photo reading**:
   1. Complete canonical human review (`review`; partial annotations stay unreviewed).
   2. Latest completed whole-image AI sweep proposal (`proposal`).
   3. Detection from the model's current version (`detection`).

While current-version detection is pending, the image workbench may display the newest available detection for inspection, whereas the units table, resolved sheet, and summary strictly use the current version.

## Baselines and rates

- **Baseline**: Denominator for a unit's rates—defaults to the unit's count on the experiment's first observation.
- **Custom baseline**: A user may assign a later observation as a unit's baseline (evaluated over the **first observation's** `countedClasses`; never inferred automatically). Deleting that observation reverts the unit to the first observation.
- **Nullability**: A baseline is missing (`gap`: `unread` | `unclear` | `event` | `model`) if that observation has no valid count over those classes, is excluded, or uses another model.
- **Rate**: `cellCount / baselineCount` on included observations using the first observation's model (`null` on the first observation itself, excluded days, other models, or zero/missing baseline).

## Exclusions

Excluded cells are omitted from summaries and day comparisons without deleting data or blocking training (changing flags/events never re-runs inference):
1. **Culture events** (take precedence over `unclear`):
   - `contaminated`, `discarded`, `missing`: exclude from the recorded observation onward.
   - `harvested`: keeps the recorded observation included; excludes subsequent observations.
   - `nonviable`: does not exclude.
2. **Unclear photos**: Unless the experiment enables `countsUnclear`, an unclear image excludes **only** the cell whose reading comes from that photo (a valid manual count overrides it; other days of the unit stay included).
3. Missing data (neither photo nor manual count) is absent, not an exclusion.

## Summaries and export

- **Treatment summary (`domain/experiments/summary.ts`)**: Always aggregates across **all units** (never paginated subsets), treating each **unit** as one replicate (`n = included units`, never seed count). Treatment rate is the mean of per-unit rates (not pooled totals). `sd` and `se` are `null` when `n < 2`. Reports `unrated` units missing a usable baseline. Hypothesis testing is left to downstream tools.
- **Excel export (`.xlsx`)**: Two sheets—**Records** (numeric counts, date cells, blank pending/missing cells, exclusion reason text for excluded cells, repeated design columns for pivoting) and **Summary** (`n`, `mean`, `SD`, `SE` per treatment/day, plus footnotes for custom baselines).
