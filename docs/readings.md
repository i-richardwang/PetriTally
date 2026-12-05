# Readings

Rules for per-unit counts, exclusions, germination rates, treatment summaries, and Excel exports. `web/src/domain/experiments/analysis.ts:unitAnalysis` is the single source of truth shared by the UI, summaries, Agent API, and workbook export.

## Classes and observations

- Built-in `seed-detector` classifies each visible seed into one of four states: `germinated` (radicle/shoot broke coat; stays germinated), `empty` (no embryo), `dead` (dead embryo), `ungerminated` (intact). Seeds occluded by grown seedlings are left unboxed.
- A model version may detect a prefix subset of its model's classes (e.g., `traditional-v1` detects only `ungerminated`); unfound classes read as `0` and are flagged as `unfound` / `detectionUnfound` on detection-sourced readings.
- Experiments select the recognition model. Each observation selects `countedClasses` (≥1 class) from that model. Changing `countedClasses` recounts existing stored tallies without re-running inference. Typical germination design: Day 0 counts `["ungerminated", "germinated", "dead"]` (excluding `empty`); later days count `["germinated"]`.

## Precedence

Each `(unit, observation)` cell holds at most one photo and one manual tally:
1. **Manual tally** (highest precedence when complete): must supply every class in `countedClasses`. Unlike photo tallies (omitted = `0`), an omitted manual class is unanswered—if `countedClasses` later expands beyond the manual tally, the cell falls back to its photo or becomes empty.
2. **Confirmed canonical annotation** (`review`), including a confirmed image with zero boxes.
3. **Detection from the pinned experiment version or, for a following experiment, the model default** (`detection`).

An archived experiment without a version pin has no detection source. Draft annotations and pending AI suggestions remain available for review in the workbench. Confirming a draft makes it eligible for experiment counts and, for a model sample, future training snapshots.

## Baselines and rates

- **Baseline**: Denominator for a unit's rates—defaults to the unit's count on the experiment's first observation.
- **Custom baseline**: A user may assign a later observation as a unit's baseline (evaluated over the **first observation's** `countedClasses`; never inferred automatically). Deleting that observation reverts the unit to the first observation.
- **Nullability**: A baseline is missing (`gap`: `unread` | `unclear` | `event`) if that observation has no valid count over those classes or is excluded.
- **Rate**: `cellCount / baselineCount` on included observations (`null` on the first observation itself, excluded days, or zero/missing baseline).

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
