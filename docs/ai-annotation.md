# AI annotation

SeedBuddy serves visual annotation through its own MCP server,
`/api/annotation/mcp`, separate from the experiment MCP server at `/api/experiments/mcp`
(see [Agent API](agent-api.md)). An agent is configured with the server its job
needs: one that annotates images connects here, one that maintains experiments
connects there, and each is authorized on its own. SeedBuddy supplies images
waiting for annotation, regional evidence and validation; the connected agent
supplies visual reasoning.

## Product workflow

The [reading rules](readings.md#where-the-numbers-come-from) define how an AI proposal contributes to counts and human review.

A run has two inputs besides the image. Its input is the boxes it begins
from: none, so the agent draws from clean pixels, or a set of boxes it refits.
Its scope is the part of the image it redraws: the whole image, or only the
regions some source-pixel boxes touch, in which case every other region keeps
its input boxes. When beginning from an AI proposal, untouched regions also keep
which of their boxes await confirmation. The touched regions are replaced in full,
including that mark. Model settings own classes, instructions, region
geometry and the model's area (`image` or `dish`), the one setting that AI
annotation shares with [training and inference](seedctl.md#dish-framing). The
server freezes these settings and the resulting coverage at creation. Seed
detection defaults to `dish`; other models default to `image`.

An agent a person connects to the annotation server, such as Claude Code or
Codex, finds the images waiting for it and annotates them from its own
conversation, many regions per conversation. Pages show the run’s progress and its completed proposal. Every completed sweep submits a changeset anchored to the canonical revision observed when the run started. A full sweep records complete coverage of the model’s required area. A scoped sweep records partial coverage. Every sweep compares only boxes centered in its scanned tile cores.

An image and model have at most one run in progress; the `ref` `{digest, modelId}` addresses that run. Accepted regions are durable, and the run stays open until every region
is accepted or an agent cancels it to start again differently. Any connected
agent, in any conversation, continues it from the first region still waiting.

## Local calibration and batch review

Use a tiled run for initial coverage. To investigate a missed seed, a duplicate, or a class disagreement, start with `annotation-inspect`. Supply a ref and one of `roi`, `points`, or `boxIds`. The response includes the source rectangle, current revision ID, model instructions, numbered stable box IDs, and two native-resolution PNGs showing the clean pixels and the canonical boxes. All operation coordinates use the original image frame.

1. Call `changeset-create` with a title and model ID. The batch captures the current instructions hash.
2. Call `changeset-append` for each image with the batch ID, digest, observed `baseRevisionId` (null for a first annotation), and an array of operations. Repeating an identical append returns its original operation IDs. Several batches can use the same base.
3. Call `changeset-submit` to freeze the batch. `changeset-read` returns operation states, conflicts and revision receipts. `changeset-list` finds batches by model.

| Operation | Fields |
| --- | --- |
| add | `box` with a stable `id`, `class`, and `bbox` |
| update | `boxId` and one or both of `class`, `bbox` |
| remove | `boxId` |
| merge | Distinct `sourceBoxIds` and one complete `kept` box using a source ID. Copy the chosen source to retain its class. |
| split | `sourceBoxId` and two or more distinct output `boxes` |
| flag | Exactly one of `boxId`, `point`, or `roi` |

Every operation accepts an optional `uncertain` boolean and a short `reason`. A cropped inspection alone establishes partial coverage. Only a finished unscoped sweep establishes full scan coverage. Sweeps retain canonical box IDs by matching exact IDs first and then matching boxes by overlap. Plausible lower-overlap replacements become a single uncertain update for review. Concurrent changes to touched sources leave a conflict for review. Use stable-ID operations to calibrate existing boxes.

A model's page announces submitted batches that still wait on a person and leads to **AI annotation review**, the model's list of batches, waiting ones first. A batch states its kind: an initial scan covers images scanned whole from nothing; a calibration changes part of an image or redraws an image already reviewed. Images in a validation subset are marked wherever a decision touches them, since accepting a change there moves the baseline versions are compared against.

An initial scan is reviewed on the whole image, one image after another across the waiting scans. The reviewer edits the AI's boxes as on any image and confirms it; confirming stores the boxes on view as the reviewed annotation with complete coverage and settles what every whole-image scan still proposed for that image: its pending operations become rejected as `superseded`, so none is applied over the confirmed boxes and no batch keeps waiting on the image. Scanned images with nothing to check can be confirmed together, and a scan that proposed no boxes is confirmed whole.

A calibration is reviewed change by change. Its queue holds what needs a look (uncertain operations, flags and conflicts), the high-confidence suggestions, which can be accepted for one image or for the whole batch at once, and what has been decided. Each change shows its place before and after, side by side or blinking while Space is held. Enter accepts, Backspace rejects, dismisses a flag or undoes an accepted change, and a class number reclassifies a single output box and accepts it. Accepting a box flag records the acknowledgement; a point or ROI flag marks the site with a question mark. O opens the image where it is kept, to draw a correction on the whole image, and leads back to the batch. Every change opens for inspection, including rejected and reverted ones; an applied change compares against its original adoption revision. A batch's menu reverts what it accepted or rejects what is left. An image page names a calibration still waiting on its image and links to it.

Each box operation compares the current canonical sources with those observed at append time. All additions require a free ID. Adoption and trial overlays check destinations of new and moved boxes, including split siblings and boxes that retain their source ID. Compound changes succeed as a unit. Revert checks subsequent revision history for edits to any affected ID and leaves a conflict receipt when it preserves a newer edit.

Automatic adoption at `changeset-submit` applies certain operations under an active grant: a grant allows given operation permissions for a dataset and split, or the whole model, up to a quantity cap, and pins the instruction hash. Each automatic adoption consumes one unit in the same transaction as the canonical write. An overlapping draft, conflicting source, uncertain operation, flag, or exhausted cap leaves the operation pending. Class and geometry updates have separate permissions, including changes to the retained source of a merge. The workbench records the grant and agent account on each automatic revision.

**Trial training** freezes the batch's undecided and accepted changes, without conflicts, over a chosen dataset into a new run using the default recipe and shared Worker queue. Limiting the changes to the training subset, as recommended, keeps the reviewed validation annotations and existing split assignments. A trial assigns splits for unassigned images only inside its frozen snapshot. A complete initial scan can supply a new training image when all pending box changes are included and every flag has been resolved. Once every operation, including each review flag, is applied or explicitly rejected, the canonical scan is complete, including when the final decision rejects a false positive. A partial initial scan stays outside training until a person verifies the complete image or a full scan supplies its annotations. A conflicting selected operation refuses the trial. Its snapshot remains available even if the changeset is later adopted or reverted.

## Authorization

A person's agent authenticates with user OAuth for the annotation resource, or
with a personal API key that holds the Image annotation scope, presented as
a bearer token. The annotation server carries no experiment or model tools, and
the experiment server accepts neither OAuth tokens bound to the annotation
resource nor keys issued for annotation alone.

OAuth discovery and connection behavior follow the [shared MCP contract](agent-api.md#mcp-surface). For annotation, the protected resource metadata is `/.well-known/oauth-protected-resource/api/annotation/mcp` and the token audience is `<BETTER_AUTH_URL>/api/annotation/mcp`.

Add the annotation server to a local client:

```bash
claude mcp add --transport http seedbuddy-annotation 'https://<workbench>/api/annotation/mcp'
codex mcp add seedbuddy-annotation --url 'https://<workbench>/api/annotation/mcp'
```

## Tool contract

`annotation-find({image})` finds image references by filename or workbench page URL and lists their experiment or dataset locations. Ambiguous matches are presented for selection.

`annotation-pending({modelId?})` lists the images in datasets and experiment
observations waiting for an agent. Images with a run in progress come first, with
its progress, to be continued with `annotation-next`. Then come those that have
incomplete canonical coverage and await an AI proposal for a model with
annotation instructions. This includes photographs with local edits. `modelId` narrows the listing to one model; a
listing names at most 100 images and reports how many wait in all.

`annotation-read({ref: {digest, modelId}})` returns how the image is annotated
for the model at the time of the call: the canonical review boxes with their `revisionId`, `complete`, and `aiApplied` state, the AI proposal and the detection
as source-coordinate instances, which of them the image reads by, and any run
still at work. It is the view to consult before calibrating or starting a run.

`annotation-start({ref: {digest, modelId}, input?, scope?})` starts the image's
run. `input` is the boxes the run begins from: a complete
source-coordinate list, the name of one of the image's annotation layers (`"review"`,
`"proposal"` or `"detection"`, as `annotation-read` lists them) taken as it stands
when the run starts, or nothing to start from the image alone. Naming an
annotation layer the image lacks is refused. `scope` is an optional list of
source-coordinate boxes `{x, y, width, height}` with the [whole-region redraw semantics](#product-workflow). A scoped run requires
`input`, and a scope touching no region or leaving the image is refused. While the
image has a run in progress, starting another is refused with that run's progress.

`annotation-next({ref})` returns progress and the `taskId` of the first region of
the image's run still waiting for an answer. It returns the same region until that
region is accepted.
It is refused when the image has no run in progress.

`annotation-cancel({ref})` cancels the image's run in progress and discards its
accepted regions, so another run can start with another input or scope.

Each region is then worked through four tools:

- `annotation-context({taskId})` returns a stable `contextId`, the frozen image,
  classes, rules, layout, scope and frozen coverage, and one unmarked whole-image OVERVIEW.
  `contextId` is the run identity: its definition is frozen, so every region of
  that run uses the same context. Load it at conversation start, when the context
  changes, and after context loss or compaction. A client may explicitly reload
  it at any time; the server does not track which conversations have seen it.
- `annotation-view({taskId})` returns `contextId`, regional source geometry,
  CLEAN, and optional numbered INITIAL references. It does not repeat the
  overview or shared rules. Core and patch rectangles are original image pixels;
  proposal coordinates remain normalized to CLEAN. Task identifiers are
  server-issued and must be used verbatim.
- `annotation-preview({taskId, instances})` validates the complete proposal,
  stores an immutable version, and returns `proposalId`, CLEAN and PROPOSED images.
  Instances have `id`, `class`, `box_2d`, and an optional `uncertain`
  flag. Where the image leaves a body's class, outline or count undecided, the
  agent draws its most likely annotation and marks those boxes `uncertain`; a person
  reviews the corresponding changeset operations in AI annotation review. A doubt never stays without
  a box, so a person only ever confirms or corrects a concrete answer.
  Coordinates are `[ymin, xmin, ymax, xmax]`, normalized to 0–1000 relative to CLEAN.
  Preparation validates the response and projects its owned boxes into source
  coordinates for rendering. The immutable response is the content accepted by
  submission and projected into the final image. PROPOSED
  shows only the boxes this region owns and will save; halo-only boxes belong to
  neighboring regions. Boxes are outlined in their class's color, and a model
  with several classes labels each box with its class and names the colors. Preview and final collection use the same projection.
- `annotation-submit({taskId, proposalId})` durably accepts exactly the previewed
  proposal. Changed geometry requires another preview. Empty regions still submit an
  empty instance list. The final accepted region automatically completes the run.

The server also advertises two built-in MCP prompts (`prompts/list`, `prompts/get`) so any connected client can load the current workflow without reading repository files:

- `annotate-initial({modelId?, image?})`: full-area tiled annotation workflow for unannotated or incomplete images, following server-supplied `annotation-context` rules.
- `calibrate-annotations({modelId?, goal?, changesetId?})`: targeted local calibration workflow using `annotation-inspect` and `changeset-*` in original image pixel coordinates, including conflict, grant, and Train/Validation split reporting.

## Evidence and caches

Images are MCP image content containing PNG bytes, not authenticated download URLs.
A hosted client must expose MCP image content to its visual model to inspect this evidence; a text-only tool renderer cannot perform the visual workflow. Only the service reads canonical AVIFs from the blob store. The default
512-pixel core, 32-pixel halo and 1× display preserve native region detail; the
shared overview is limited to a 1024-pixel longest side. Display magnification
changes presentation, not final coordinates. Runs are limited to 4096 regions;
increase core size for larger images.

The image asset module prepares regional evidence on first access for image
and dish runs alike, outside database transactions. A cold preparation decodes
the canonical AVIF once and uses those pixels for lossless PNG regions and an
unmarked base overview. A scoped or dish run prepares only the regions it assigns;
their assets are shared with whole-image runs. Region geometry is shared with task
planning; rules, initial boxes and proposals are not part of the image assets.
The source digest, core size, halo, display scale and renderer version identify
reusable assets in the blob store, including after a server restart.
A completion receipt identifies an asset plan. Incomplete preparations reuse
finished images and resume the same preparation path.

Regional preparation follows the shared [image processing budget](images.md#previews-and-processing). A 32 MiB LRU retains encoded
evidence, not decoded originals. Context reads the overview; views and previews
read CLEAN. Reference and proposal overlays use a separate 16 MiB LRU and at most
two concurrent renders. Decoder and render working memory are additional to these
cache budgets. The run's state is checked even on cache hits.
Collection removes derived assets when their source Image is unreferenced.

## Dish coverage

A dish run covers the dish its image's stored [analysis](images.md) found.
Coverage expands the detected radius by 15%; the same coverage frames the
image for a `dish` model's training snapshots and trained versions, see
[dish framing](seedctl.md#dish-framing). A core is omitted only when its
rectangle is wholly outside that coverage; crossing and tangent cores remain.
Grid IDs, patches, halos and box ownership stay unchanged. Evidence and boxes are
never masked or clipped to the circle. `scope` intersects coverage with the redraw regions. Progress counts assigned tasks. Cores outside dish coverage retain their input boxes as part of the unreviewed proposal, awaiting human confirmation; only input boxes already marked uncertain retain an uncertainty check.

Starting a run reads metadata in one transaction, freezes coverage and tasks, and
performs no image I/O, detection or PNG preparation. Missing, obsolete,
no-candidate or invalid-circle analysis keeps full-image coverage, and the start
logs its reason with the image and run IDs. Analysis refreshes and model settings
never alter a frozen run.

## Batch workflow

Visual criteria live in a single place: each model's stored `annotation.instructions`. The server delivers those instructions inside `annotation-context` and `annotation-inspect` and pins their hash on every changeset and pre-authorization grant.

For single-agent sessions, use the server's built-in MCP prompts (`annotate-initial` or `calibrate-annotations`). For a tiled initial run, a conversation loops through `annotation-next`, `annotation-view`, `annotation-preview` and `annotation-submit` using the [context loading rules](#tool-contract); context loading is read-only and does not advance the run. For 20 fresh regions with one preview each, this flow delivers one overview, 20 CLEAN views and 40 preview images (image messages, not model tokens).

For multi-agent batch work, use the templates under `docs/ai-annotation-prompts/`:

- [coordinator](ai-annotation-prompts/coordinator.md): routes initial full-area runs vs targeted local calibration (and rare explicit whole-image redraws), enforces concurrency and handoff limits, submits shared calibration batches once, and summarizes receipts by status and dataset split.
- [annotator](ai-annotation-prompts/annotator.md): regional worker (at most 12 accepted regions or 15 minutes per fresh subagent) that inspects its own previews before submitting.
- [calibrator](ai-annotation-prompts/calibrator.md): targeted local calibration worker that inspects native-resolution crops via `annotation-inspect` and appends original-pixel semantic operations to a coordinator-owned changeset.

Reading precedence follows the [reading rules](readings.md#where-the-numbers-come-from).

## Persistence and failure semantics

Tool handler failures and SDK argument validation follow the [shared MCP error contract](agent-api.md#error-contract).

Postgres is the single authority:

- `annotation_runs`: frozen input and scope, aggregate progress and final
  proposal.
- `annotation_tasks`: frozen core/patch geometry and accepted regional response.
- `annotation_previews`: immutable proposal versions of a region.

Rendering happens outside acceptance transactions. Short transactions serialize
run changes, validate geometry, accept a region and update progress. Concurrent
final submissions cannot complete a run twice. Source-coordinate boxes are owned
by the half-open core containing their centers. Neighbors read the same seam
object independently, so their centers can disagree; collection therefore reads
every region's boxes, halo context included, and treats boxes from different
regions overlapping by IoU ≥ 0.5 as one object, whatever class each region
judged it, at most one box per region, strongest overlaps first. Each object
yields one box, its class included: a retained input box first, then a box its
region owns, then a whole halo box over a cut one. A halo box its owning
region did not confirm is dropped. Seam collection treats frozen input under the [scope rules](#product-workflow) as retained boxes. Overlaps
within one region are never merged. Owned boxes touching internal patch edges
are rejected. A box's uncertainty is the agent's own judgment and stays with
the box chosen for its object. Frozen input uncertainty, when present, describes
the input proposal; bare boxes carry no such assessment. Geometry validation does not
establish visual accuracy.

A transport retry of an accepted proposal is idempotent. A cancelled run is not resumed; another run starts over.
