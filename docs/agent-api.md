# Agent API

Exposes workbench operations for experiments, model corpora, models, training, and inference over HTTP and MCP from a single registry (`web/src/server/agent/operations.ts`). Query `GET /api/agent/operations` for the live operation list, flags, and JSON Schemas.

## Authentication

- **API keys**: Personal key (`vf_…`, scope `Experiment records`) via `Authorization: Bearer vf_…`.
- **MCP OAuth 2.1**: Supported on `/api/experiments/mcp` (see [MCP surface](#mcp-surface)).
- Account/credential state is re-checked on every request (revoking, disconnecting, suspending, or deleting takes effect immediately).

## HTTP surface

| Endpoint | Purpose |
| --- | --- |
| `GET /api/agent/operations` | List operations (`query`/`command`, `destructive`, input/output JSON Schemas) |
| `POST /api/agent/<name>` | Execute an operation with JSON input (`{"result": ...}`) |
| `POST /api/agent/images` | Idempotently upload raw image bytes (exact `Content-Length`, ≤64 MiB) → `{"result":{"digest":"…"}}` |

Error body: `{"error":{"code":"…","message":"…"}}`. Status mapping: `400` (`invalid_request`), `401` (`unauthorized`), `404` (`not_found`), `409` (`conflict`), `411` (missing/invalid `Content-Length`), `413` (payload too large), `500` (`internal_error`, no details leaked).

## MCP surface

`POST /api/experiments/mcp` serves stateless Streamable HTTP MCP (`2026-07-28` and `2025-06-18`; `GET`/`DELETE` return `405 Allow: POST` after auth). Visual box annotation uses the separate [AI annotation MCP server](ai-annotation.md).

```bash
claude mcp add --transport http seedbuddy-experiments 'https://<workbench>/api/experiments/mcp'
codex mcp add seedbuddy-experiments --url 'https://<workbench>/api/experiments/mcp'
```

- **OAuth 2.1**: Unauthenticated calls receive `401` with RFC 9728 `WWW-Authenticate` (`/.well-known/oauth-protected-resource/api/experiments/mcp`). Supports Bearer and DPoP tokens (replay-protected), public-IP/DNS-pinned Client ID Metadata Documents (no redirects), and dynamic registration.
- **Isolation**: Tokens are audience-bound to `<BETTER_AUTH_URL>/api/experiments/mcp` (rejected by `/api/annotation/mcp`). `Host` and browser `Origin` must match `localhost` or `BETTER_AUTH_URL`.
- **Binary transfers**: Image bytes (`POST /api/agent/images`) and model weights (`prepare-model-upload` → HTTP `PUT` → `register-model-upload`) always transfer over HTTP, never base64 over MCP.

## Error and upload contracts

- Domain errors (`ValidationError`, `ConflictError`, `NotFoundError`) project to coarse transport codes (`invalid_request`, `conflict`, `not_found`, `unauthorized`, `internal_error`); MCP returns `isError: true` with JSON text content.
- All raw-body uploads enforce exact `Content-Length` (`411` missing/invalid, `413` over limit, `400` truncated).
- Non-agent error shapes: `/api/images` and `/api/transfer/*` return `{"error":"…"}` (plain text `404`/`500` where applicable); `/api/worker/*` returns plain text (`426` protocol mismatch, `401` unknown token, `403` suspended owner, `422` invalid detection, `404` missing run, `409` ownership conflict).

## Transfer surface

Authenticate with a personal API key scoped to `Corpus transfer`. Upload image blobs before sending a manifest.

| Endpoint | Result |
| --- | --- |
| `GET /api/transfer/models/:model` | Returns the full corpus manifest. Add `?tag=<name>` to select a tag by case-insensitive name within the model. An invalid tag returns 400, an unknown model or tag returns 404, and an oversized manifest returns 422. |
| `PUT /api/transfer/models/:model` | Imports a manifest whose `model.id` matches the URL. Returns 201 with `{"modelId":"…","tagId":null}` for the full corpus or the new tag UUID in `tagId` for a subset. A malformed manifest or mismatched model ID returns 400. An existing tag on this model returns 409 for a subset import. |
| `GET /api/transfer/images/:digest` | Returns canonical AVIF bytes. |
| `PUT /api/transfer/images/:digest` | Stores a canonical AVIF image after verifying its digest. |

See [Corpus transfer](domain.md#corpus-transfer) for scope names, limits and archive layout.

## Experiment lifecycle

`create-experiment` requires `modelId`. `update-experiment` accepts a different model while the experiment has zero observations. Observation operations inherit the experiment model and accept per-day `countedClasses`. `set-experiment-version-pin` takes `{experiment, versionId}`, with null following the model default on an active experiment. Clearing the pin on an archived experiment returns a conflict. `archive-experiment` records the archive time and captures the default version when available. `unarchive-experiment` retains the pin. Both take `{experiment}`.

## Model corpus operations

Use `list-model-samples`, `add-model-samples`, `remove-model-samples` and `set-sample-split` with a model ID. Add stored digests and filenames, or select photographs from a linked experiment. `find-images` accepts a filename or workbench link and optional model and tag filters. Each result identifies a model and digest and lists all experiment and corpus placements for that pair. A model image link can also resolve an unplaced stored image. A tag filter requires corpus membership with that tag for every input type.

Use `list-model-tags`, `create-model-tag`, `rename-model-tag` and `delete-model-tag` to manage labels. `tag-model-samples` and `untag-model-samples` take a model ID, tag ID and image digests.

## Training and model delivery

`start-training-run` takes `model`, optional `tags` (tag IDs), `recipe` and a nullable `targetWorkerId`. `control-training-run` takes the model, run ID, expected attempt and control action.

Training and model operations execute under the authenticated account (`list-training-workers` returns shared Workers + caller's personal Workers; targeting another user's personal Worker returns `conflict`). `import-training-record` accepts up to 300 epoch observations per batch and rejects conflicting duplicate metrics.

`list-training-runs` and `get-training-run` return a `kind` of `managed` or `offline`. Managed runs include execution state and a snapshot ID. Offline records include their declared external corpus. The detail response includes measured epochs and output versions.

A bundle declares training membership in `provenance.corpus`. The benchmark uses `trainDigests` and any `snapshotId` that matches a local snapshot of the same model. See [`seedctl`](seedctl.md#training-and-model-delivery) for recipes and local delivery.
