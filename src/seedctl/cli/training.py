from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any
from uuid import uuid4

from seedctl.cli.connection import client, connection_options
from seedctl.cli.output import json_output
from seedctl.contracts.inference import inference_mode_for_area
from seedctl.contracts.validation import outbound
from seedctl.datasets.manifest import load_dataset_manifest, manifest_path
from seedctl.detectors.ultralytics import train_yolo_detector
from seedctl.detectors.ultralytics.dataset import prepare_yolo_dataset
from seedctl.io.files import write_text_atomically
from seedctl.models.bundle import training_bundle, training_provenance, write_bundle
from seedctl.training.history import read_epochs
from seedctl.training.recipe import TrainingRecipe


def _run(args: argparse.Namespace) -> int:
    if args.local:
        if args.worker:
            raise ValueError("--worker cannot be combined with --local")
        if not args.output:
            raise ValueError("Local training requires --output")
    elif args.resume or args.output or args.device or args.data_root:
        raise ValueError(
            "--resume, --output, --device and --data-root apply only to --local; use training resume for managed tasks"
        )
    spec = json.loads(Path(args.spec).read_text())
    required = {"dataset", "recipe"} if args.local else {"model", "recipe"}
    allowed = required if args.local else required | {"tags"}
    if not isinstance(spec, dict) or not required <= spec.keys() <= allowed:
        raise ValueError(f"Training spec requires {', '.join(sorted(required))}")
    if "tags" in spec and not (
        isinstance(spec["tags"], list)
        and all(isinstance(tag, str) for tag in spec["tags"])
    ):
        raise ValueError("Training tags must be a list of tag IDs")
    if not args.local:
        json_output(
            client(args).call(
                "start-training-run",
                {
                    **spec,
                    "recipe": outbound("training-recipe", spec["recipe"]),
                    "targetWorkerId": args.worker,
                },
            )
        )
        return 0
    recipe = TrainingRecipe.from_document(spec["recipe"])
    output = Path(args.output).resolve()
    data_root = args.data_root or Path("data")
    source = manifest_path(data_root, spec["dataset"])
    manifest = load_dataset_manifest(source)
    identity = {"spec": spec, "dataset": manifest.to_dict()}
    identity_text = json.dumps(identity, sort_keys=True, separators=(",", ":"))
    input_path = output / "input.json"
    if output.exists():
        if not args.resume:
            raise ValueError(
                "Training output exists; use --resume to continue its fixed inputs"
            )
        if not input_path.is_file() or input_path.read_text() != identity_text:
            raise ValueError("Resume inputs differ from the saved recipe or dataset")
    else:
        if args.resume:
            raise ValueError("Cannot resume a missing training directory")
        output.mkdir(parents=True)
        input_path.write_text(identity_text)
    dataset = prepare_yolo_dataset(
        manifest.annotated,
        manifest.classes,
        data_root,
        output / "dataset",
        seed=recipe.parameters["seed"],
        mode=inference_mode_for_area(manifest.area),
    )
    exported = json.loads(dataset.with_name("manifest.json").read_text())
    fingerprint = hashlib.sha256(
        json.dumps(
            {"input": identity, "export": exported},
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    provenance = training_provenance(
        fingerprint=fingerprint,
        snapshot_id=None,
        train_digests=[
            image["digest"] for image in exported["images"] if image["split"] == "train"
        ],
        dataset_description=f"Pulled dataset {manifest.dataset}; exact input in input.json and exported splits in {dataset.with_name('manifest.json').relative_to(output)}",
        evaluation_description="Exported validation split",
    )
    record_path = output / "record.json"
    record = {"recipe": spec["recipe"], "dataset": provenance["dataset"]}
    if record_path.exists():
        saved = outbound("training-record-spec", json.loads(record_path.read_text()))
        run_id = saved["runId"]
        if "trainDigests" not in saved["dataset"]:
            record["dataset"] = {
                k: v for k, v in provenance["dataset"].items() if k != "trainDigests"
            }
        if saved != {"runId": run_id, **record}:
            raise ValueError("Training record differs from the frozen inputs")
        provenance["dataset"] = saved["dataset"]
    else:
        run_id = f"train-{uuid4()}"
        write_text_atomically(
            record_path, json.dumps({"runId": run_id, **record}, indent=2) + "\n"
        )
    result = train_yolo_detector(
        dataset,
        output / "training",
        parameters=recipe.parameters,
        model=recipe.base_model_reference,
        model_digest=recipe.base_model_digest,
        runtime_version=recipe.runtime_version,
        device=args.device,
        resume_required=args.resume,
        on_epoch=lambda epoch: print(json.dumps(epoch.to_dict()), flush=True),
    )
    document = training_bundle(
        result, list(manifest.classes), provenance, mode=exported["mode"]
    )
    epochs = read_epochs(output / "training" / "epochs.jsonl")
    print(
        write_bundle(
            result.best_weights,
            document,
            output / "bundle",
            history={"runId": run_id, "epochs": epochs},
        )
    )
    return 0


def _import_history(args: argparse.Namespace) -> int:
    if args.version:
        target: dict[str, Any] = {"kind": "version", "versionId": args.version}
        if args.run_id:
            target["runId"] = args.run_id
        if args.selected_epoch is not None:
            target["selectedEpoch"] = args.selected_epoch
    else:
        if args.selected_epoch is not None:
            raise ValueError("--selected-epoch requires --version")
        target = {"kind": "record", "runId": args.run_id}
        if args.spec:
            spec = json.loads(args.spec.read_text())
            if not isinstance(spec, dict):
                raise ValueError("Training spec must be an object")
            if args.run_id and spec.get("runId", args.run_id) != args.run_id:
                raise ValueError("--run-id differs from the supplied record")
            spec.setdefault("runId", args.run_id)
            if isinstance(dataset := spec.get("dataset"), str):
                spec["dataset"] = {
                    "description": dataset,
                    "fingerprint": None,
                    "snapshotId": None,
                }
            outbound("training-record-spec", spec)
            target.update(
                runId=spec["runId"],
                inputs={"recipe": spec["recipe"], "dataset": spec["dataset"]},
            )
        if not target["runId"]:
            raise ValueError("An independent training record requires a run ID")
    epochs = read_epochs(args.epochs) if args.epochs else []
    json_output(
        client(args).call(
            "import-training-record",
            {"model": args.model, "target": target, "epochs": epochs},
        )
    )
    return 0


def _remote(args: argparse.Namespace) -> int:
    if args.training_command == "workers":
        operation, arguments = "list-training-workers", {}
    elif args.training_command == "list":
        operation, arguments = "list-training-runs", {"model": args.model}
    elif args.training_command == "get":
        operation, arguments = "get-training-run", {"runId": args.run}
    else:
        control: dict[str, Any] = {"action": args.training_command}
        if args.training_command == "resume":
            control.update(targetWorkerId=args.worker, restart=args.restart)
        operation, arguments = (
            "control-training-run",
            {
                "model": args.model,
                "runId": args.run,
                "attempt": args.attempt,
                "control": control,
            },
        )
    json_output(client(args).call(operation, arguments))
    return 0


def add_training_commands(commands: Any) -> None:
    parser = commands.add_parser(
        "training", help="Run local training or control workbench training"
    )
    sub = parser.add_subparsers(dest="training_command", required=True)
    start = sub.add_parser("run")
    start.add_argument(
        "--spec",
        required=True,
        help="JSON with model, optional tags and recipe; local mode uses dataset and recipe",
    )
    start.add_argument("--local", action="store_true")
    start.add_argument("--worker")
    start.add_argument("--output")
    start.add_argument("--data-root", type=Path)
    start.add_argument("--device")
    start.add_argument("--resume", action="store_true")
    connection_options(start, "experiments")
    start.set_defaults(handler=_run)
    history = sub.add_parser(
        "import", help="Record offline epochs without transferring weights"
    )
    history.add_argument("--model", required=True)
    history.add_argument("--epochs", type=Path)
    history.add_argument(
        "--selected-epoch", type=int, help="Known epoch of the delivered version"
    )
    history.add_argument("--run-id")
    source = history.add_mutually_exclusive_group()
    source.add_argument("--version", help="An existing imported version")
    source.add_argument(
        "--spec",
        type=Path,
        help="Training recipe and dataset provenance for an independent run",
    )
    connection_options(history, "experiments")
    history.set_defaults(handler=_import_history)
    for name in ("workers", "list", "get", "pause", "cancel", "resume"):
        command = sub.add_parser(name)
        if name == "list":
            command.add_argument("--model", required=True)
        elif name != "workers":
            command.add_argument("run")
        if name in {"pause", "cancel", "resume"}:
            command.add_argument("--model", required=True)
            command.add_argument("--attempt", type=int, required=True)
        if name == "resume":
            command.add_argument("--worker")
            command.add_argument("--restart", action="store_true")
        connection_options(command, "experiments")
        command.set_defaults(handler=_remote)
