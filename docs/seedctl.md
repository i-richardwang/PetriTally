# seedctl

Operator CLI and native Worker runtime for [SeedBuddy](../README.md). Runs inference and training Workers, transfers model corpora, and executes local detection/training.

- Background Worker services use `launchd` (macOS only); on Linux and Windows, run foreground Workers with `seedctl worker run`.
- `corpus`, `recognize`, `traditional`, `training`, and `models` commands run on any Python 3.11+ host.

## Install

Install or upgrade from the workbench's bundled wheel (unauthenticated) to match its protocol revision:

```bash
uv tool install --reinstall 'seedctl[yolo] @ https://<workbench>/worker-package/<file>'
```

The `yolo` extra adds Ultralytics for YOLO inference and training; without it, Workers serve only the traditional detector and accept no training runs.

Install from source for development or offline CLI use:

```bash
git clone https://github.com/i-richardwang/SeedBuddy.git && cd SeedBuddy
uv tool install --from '.[yolo]' seedctl
```

## Workers

Enroll a Worker on the workbench **Workers** page (or automatically via the [Desktop app](desktop.md)):

```bash
seedctl worker setup mac-studio --server https://<workbench> --device mps --poll-seconds 5
seedctl worker list | status | doctor | logs --follow | start | restart | stop <profile>
```

- `--no-service` skips `launchd` setup (for external supervisors). Tokens save to `~/.seedbuddy/profiles/<profile>/config.toml` (`0600`); LaunchAgent plists contain no credentials.
- **Protocol & refusals**: Workers make outbound requests only with `SeedBuddy-Worker-Protocol`. `426` (`incompatible`), `401` (`unenrolled`), and `403` (`suspended`) stop the Worker without retrying. Upgrade order: stop Workers → deploy workbench → reinstall wheel → restart Workers.
- **Hosted mode & cleanup**: `seedctl worker run <profile>` enforces a single-process profile lock. `--hosted` reads host protocol 1 on stdin (`drain\n` finishes admitted work; `stop\n` or EOF interrupts) and stamps every `status.json` write with PID and `SEEDBUDDY_HOST_RUN`. Child executions run in POSIX process groups or Windows kill-on-close Job Objects; failed tree cleanup retains the profile lock and retries rather than admitting new work. A 30 s shutdown watchdog forces exit after closing execution trees.
- **Cache & checkpoints**: Canonical images cache by digest (LRU past 20 GiB, pinning active tasks; training exports hard-link when on the same filesystem). Training runs bind to their claiming Worker and keep local checkpoints (`weights/last.pt`, `best.pt`, `epochs.jsonl`) until final weight upload (≤8 MiB parts, 512 MiB max). Undelivered attempt bundles stay on disk for retry or `models import`.

## Corpus transfer

Requires a `Corpus transfer` API key (`SEEDBUDDY_SERVER_URL`, `SEEDBUDDY_API_KEY`; see [Corpus transfer](domain.md#corpus-transfer)):

```bash
seedctl corpus pull --model seed-detector --tag fixtures --data-root data
seedctl corpus push --model seed-detector --tag fixtures --data-root data
seedctl corpus export-yolo --model seed-detector --tag fixtures --data-root data \
  --output output/datasets/fixtures-yolo --validation-fraction 0.2 --seed 42
```

Use `--model` on every command in this group. Omit `--tag` for the whole corpus or pass a tag name for a subset. Pull stores the server’s canonical tag spelling. Use that spelling for subsequent local commands. The data root uses the same bounded manifest filename and content-addressed blob paths as a workbench ZIP. Reads verify blob SHA-256 digests. See [Corpus transfer](domain.md#corpus-transfer).

## Local detection and traditional training

```bash
seedctl recognize --model seed-detector --tag fixtures --data-root data --output output/recognition
seedctl traditional evaluate --model seed-detector --tag fixtures --data-root data
seedctl traditional train --model seed-detector --tag fixtures --data-root data --output output/models/traditional-candidate
```

Use `--candidate-model <file.json>` with `recognize` or `traditional evaluate` to supply custom candidate scoring parameters.

## Training and model delivery

Managed Workers and local runs produce identical portable bundles (`bundle.json` + `weights.pt`, plus `history.json` locally). Immutable YOLO26 presets live in `configs/yolo26/` (AdamW `lr=0.001`, Mosaic/MixUp/Copy-Paste disabled).

- **MPS memory cap**: On macOS, `MPS_MEMORY_BOUNDS` caps PyTorch's Metal allocator to the recommended working set to prevent swap thrashing (OOM in epoch 1 halves batch size automatically; override with `PYTORCH_MPS_*_WATERMARK_RATIO`).
- **Validation & pipeline constraints**: Validation scores full frames and calibrates best-F1 confidence. Multi-GPU training is unsupported. Only `mode: "whole_image"` or `"dish"` with `iou: 0.7` (whole-frame or tiled) is accepted at registration.

### Dish framing

For `dish` models, snapshots and manifests freeze per-image dish crop windows (expanded by coverage margin, clipped to image bounds; fallback to full frame when undetected). Exports preserve canonical AVIF bytes and crop identically in training, validation, and inference via `StoredImageDetectionTrainer` / `StoredImageValidator` (no global Ultralytics monkey-patching). Bundle `inference.mode` must match the snapshot's area.

### Resolution and tiles

Frames scale their longer edge to `imgsz` and slice into `tile × tile` windows when `tile < imgsz` (≥25% overlap). Each tile owns a non-overlapping core along overlap midlines; objects belong to the tile whose core holds their center (no cross-tile NMS; `max_det` applies per tile). Training samples random tiles; validation and inference reassemble full frames. Both `imageSize` and `tileSize` enter the artifact digest.

### CLI commands

Managed training takes a model ID in `model`, optional tag IDs in `tags`, and a complete `recipe`. Workers receive the frozen snapshot through protocol revision 3. For local training, supply the model ID in `model`, an optional tag name in `tag`, and the same `recipe`. Both workflows record the exported training digests in new bundle provenance. Resuming a local run preserves its original corpus declaration and run ID.

```bash
# Local training & resume (input.json must match canonical spec + manifest)
seedctl training run --local --spec training.json --data-root data --device mps --output output/my-training
seedctl training run --local --resume --spec training.json --data-root data --device mps --output output/my-training

# Managed training (requires Experiment records API key)
seedctl training workers
seedctl training run --spec managed-training.json --worker mac-studio
seedctl training list --model seed-detector
seedctl training get <run-id>
seedctl training pause|resume|cancel <run-id> --model <model-id> --attempt <n>

# Model import, external packing, and offline history
seedctl models import output/my-training/bundle --model seed-detector
seedctl models list --model seed-detector
seedctl models use --model seed-detector --version <version-id>
seedctl models pack --weights last.pt --metadata bundle-meta.json --output output/candidate
seedctl training import --model seed-detector --version <version-id> --epochs results.csv
```

Local exports are immutable (`layout_version` verified; legacy unversioned exports auto-migrate atomically into `dataset/layout-2/`). Packaging/import verify weights on CPU; upload reservations expire after 24 h; identical imports are idempotent. See [Agent API](agent-api.md#training-and-model-delivery) for HTTP/MCP delivery.
