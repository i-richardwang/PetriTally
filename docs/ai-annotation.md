# AI annotation

`/api/annotation/mcp` is a dedicated MCP server for visual box annotation, isolated from `/api/experiments/mcp` ([Agent API](agent-api.md)). SeedBuddy supplies queued images, regional crops, validation, and changeset review; the connected vision agent supplies box predictions.

## Authorization

Authenticate via OAuth 2.1 (audience `<BETTER_AUTH_URL>/api/annotation/mcp`, metadata at `/.well-known/oauth-protected-resource/api/annotation/mcp`) or an `Image annotation` API key. Strictly isolated from `/api/experiments/mcp`.

```bash
claude mcp add --transport http seedbuddy-annotation 'https://<workbench>/api/annotation/mcp'
codex mcp add seedbuddy-annotation --url 'https://<workbench>/api/annotation/mcp'
```

## Workflows

AI output never mutates canonical human annotations directly—every completed sweep or calibration produces a **changeset** reviewed in **AI annotation review** (`/models/$model/changesets`). See [Readings](readings.md#precedence) for how proposals enter counts.

1. **Tiled sweep** (initial full-area coverage or explicit redraws): `annotation-start` → loop `annotation-next` / `annotation-context` / `annotation-view` / `annotation-preview` / `annotation-submit`.
   - At most one active run per `(digest, modelId)`; settings and coverage freeze at run start. Accepted regions persist durably across conversations; completing the final region submits a changeset anchored to the starting revision.
   - Coordinates in `annotation-preview` are `[ymin, xmin, ymax, xmax]` normalized `0–1000` relative to `CLEAN`.
2. **Local calibration** (targeted fixes): `annotation-inspect` + `changeset-create` / `changeset-append` / `changeset-submit`.
   - Uses native-resolution crops and original-image pixel coordinates `{ x, y, width, height }`.
   - `changeset-submit` freezes the batch and flags conflicts (`pending-overlap`, `source-changed`, `site-occupied`, `id-occupied`, `class-unavailable`) without writing revisions.
3. **Human review & trial training**: Initial scans confirm whole-image (settling pending whole-image proposals as `superseded`); calibrations review change by change; trial training overlays a batch onto a frozen dataset snapshot without altering canonical reviews.

Built-in MCP prompts (`annotate-initial`, `calibrate-annotations`) and live tool schemas are served by the MCP endpoint. Multi-agent prompt templates live in [`docs/ai-annotation-prompts/`](ai-annotation-prompts/coordinator.md).

## Evidence, dish coverage, and seam collection

- **Evidence & caches**: Returned as MCP PNG image content (clients must pass MCP images to a vision model). Default tiling: 512 px core, 32 px halo, 1× scale, ≤4096 regions. Derived PNGs cache in blob storage (GC'd with source image) and bounded in-memory LRUs (32 MiB evidence, 16 MiB overlays, max 2 concurrent renders).
- **Dish coverage**: Expands stored dish circle radius by 15% (shared with [dish framing](seedctl.md#dish-framing)); wholly outside cores are skipped, pixels/boxes are never clipped, and missing analysis falls back to full image (logged).
- **Seam deduplication**: Each half-open core owns boxes whose centers fall inside it; owned boxes touching internal patch edges are rejected. At run completion, cross-region boxes overlapping at IoU ≥ 0.5 merge into one object (≤1 per region, highest IoU first), preferring retained input → core-owned → unclipped halo; unconfirmed halo-only boxes are dropped. Within-region overlaps are never merged.
- **Idempotency**: Retrying an accepted `annotation-submit` is idempotent; cancelled runs cannot be resumed.
