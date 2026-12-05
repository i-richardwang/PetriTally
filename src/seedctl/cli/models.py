from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from seedctl.cli.connection import client, connection_options
from seedctl.cli.output import json_output
from seedctl.detectors.ultralytics.detector import (
    UltralyticsDetector,
    YoloInferenceSettings,
)
from seedctl.detectors.ultralytics.runtime import require_ultralytics_version
from seedctl.models.bundle import (
    read_bundle,
    validate_bundle,
    weights_descriptor,
    write_bundle,
)
from seedctl.training.history import read_epochs


def _verify_runtime(document: dict[str, Any], weights: Path) -> None:
    required = document["training"]["runtime"]["version"]
    require_ultralytics_version(required)
    settings = document["inference"]
    detector = UltralyticsDetector(
        weights,
        YoloInferenceSettings.decode(settings, "model bundle.inference"),
        tuple(document["classes"]),
        "cpu",
    )
    detector.validate_weights()


def _pack(args: argparse.Namespace) -> int:
    document = json.loads(Path(args.metadata).read_text(encoding="utf-8"))
    weights = Path(args.weights)
    document["weights"] = weights_descriptor(weights)
    validate_bundle(document, weights)
    _verify_runtime(document, weights)
    history = _history(args.epochs, args.run_id)
    print(write_bundle(weights, document, Path(args.output), history=history))
    return 0


def _history(
    epochs: Path | None, run_id: str | None, directory: Path | None = None
) -> dict[str, Any] | None:
    history: dict[str, Any] = {}
    if directory is not None and (source := directory / "history.json").is_file():
        history = json.loads(source.read_text(encoding="utf-8"))
        if not isinstance(history, dict):
            raise ValueError(f"{source}: expected a training history object")
    if epochs:
        history["epochs"] = read_epochs(epochs)
    if run_id:
        if "runId" in history and history["runId"] != run_id:
            raise ValueError("--run-id differs from the bundled training record")
        history["runId"] = run_id
    return history or None


def _import_bundle(args: argparse.Namespace) -> int:
    directory = Path(args.bundle)
    document, weights = read_bundle(directory)
    history = _history(args.epochs, args.run_id, directory)
    _verify_runtime(document, weights)
    json_output(
        client(args).import_bundle(document, weights, args.model, history=history)
    )
    return 0


def add_model_commands(commands: Any) -> None:
    models = commands.add_parser(
        "models", help="Package, register and select immutable model versions"
    )
    sub = models.add_subparsers(dest="model_command", required=True)
    package = sub.add_parser(
        "pack",
        help="Package existing weights with explicit inference and provenance metadata; no training",
    )
    package.add_argument("--weights", required=True)
    package.add_argument(
        "--metadata",
        required=True,
        help="Bundle manifest; weights descriptor is calculated from the file",
    )
    package.add_argument("--run-id", help="Stable run ID for this training history")
    package.add_argument(
        "--epochs",
        type=Path,
        help="Include an epoch journal or Ultralytics results.csv",
    )
    package.add_argument("--output", required=True)
    package.set_defaults(handler=_pack)
    upload = sub.add_parser(
        "import", help="Upload and register a candidate version without selecting it"
    )
    upload.add_argument("bundle")
    upload.add_argument(
        "--epochs",
        type=Path,
        help="Epoch journal or results.csv (defaults to the bundled journal)",
    )
    upload.add_argument(
        "--run-id", help="Associate this version with an existing or named offline run"
    )
    upload.add_argument("--model", required=True)
    connection_options(upload)
    upload.set_defaults(handler=_import_bundle)
    for name, operation in [
        ("list", "list-model-versions"),
        ("use", "use-model-version"),
    ]:
        parser = sub.add_parser(name)
        parser.add_argument("--model", required=True)
        if name == "use":
            parser.add_argument("--version", required=True)
        connection_options(parser)
        parser.set_defaults(handler=_remote_model, operation=operation)


def _remote_model(args: argparse.Namespace) -> int:
    arguments = {"model": args.model}
    if args.operation == "use-model-version":
        arguments["version"] = args.version
    json_output(client(args).call(args.operation, arguments))
    return 0
