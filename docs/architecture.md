# Architecture

SeedBuddy has four top-level components:
- **`web/`**: Workbench UI, API server, PostgreSQL schema, Agent API, and MCP servers (TypeScript, React 19, TanStack Start, Bun).
- **`src/seedctl/`**: Python Worker runtime, dataset transfer CLI, detectors, and training runner.
- **`desktop/`**: Electron app wrapping the workbench UI and hosting a local personal Worker. Communicates strictly via HTTP, the `seedctl` CLI, and `status.json` (no shared imports).
- **`packages/seedbuddy/`**: Standalone Python CLI for photograph sorting and review (zero dependencies on `seedctl` or `web/`; pins its `dish-recipe.json` copy to `seedctl`'s via test).

## Web boundaries

Enforced automatically by `bun run architecture:check` (`web/scripts/architecture.ts`); Vite also blocks `web/src/server/` from client bundles.

- `domain/` and `lib/` are pure TypeScript (no React, i18n, `features/`, `server/`, or browser globals; `lib/` cannot import `domain/`).
- `ui/` may use domain types, never `features/` or Server Functions.
- `features/` owns browser requests, form state, and interaction lifetimes.
- `routes/` and `functions/` are thin entry points; client components must stay SSR-safe (no browser globals during render).

See [Backend architecture](backend-architecture.md) for server rules.

## Contracts and errors

- Zod schemas in `web/src/domain/` are the single source of truth for UI forms, server validation, and generated Python JSON Schemas ([Wire contracts](backend-architecture.md#wire-contracts)).
- Domain errors inherit `web/src/domain/errors.ts` with stable codes. Server Functions serialize expected refusals as `business_failure` for UI translation; HTTP/MCP adapters map them to protocol status codes.

## Annotation lifetime

- `ImageWorkbench` keeps one `ImageViewport` mounted across edits, saves, and conflicts (preserving layers, zoom, pan, and preview-to-full layering).
- Edit lock is module-global: starts locked on page load and persists across image switches until reload.
- Drafts track the loaded base revision (`null` if unreviewed). Unedited drafts track live refreshes; once edited, saves send the base revision so external edits fail with a conflict without closing the draft.
- Enter or Mod+S confirms an unverified image. Save draft preserves partial coverage. Whole-image confirmation submits the edited scan candidate with its observed revision and operation IDs.
- Experiment reads and inference demand resolve the pinned version first, then the model default. Archive and model changes serialize with observation creation on the experiment row.

## Python boundaries and execution identity

- Python layer dependencies and cycle freedom are enforced by `scripts/check_architecture.py` (the authoritative layer graph).
- **Runtime fingerprint** identifies execution code: traditional detection hashes all behavior-relevant source modules (checked by import-closure test); Ultralytics hashes the framework version plus adapter/contract/validator files.
- **Artifact digest** identifies model weights and inference configuration ([`seedctl`](seedctl.md#training-and-model-delivery)).

## Database schema

Startup applies forward migrations in `web/drizzle/` via [database bootstrap](backend-architecture.md#persistence-and-startup). Applied migrations are immutable.

## Model corpus

The web corpus module owns sample membership, tags and archive transfer. Training freezes corpus contents into immutable snapshots. Inference scheduling and version comparison share one live validation benchmark query.
