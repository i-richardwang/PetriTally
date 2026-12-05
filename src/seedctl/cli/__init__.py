from __future__ import annotations

import argparse
import sys
from pathlib import Path

import httpx

from seedctl.cli.connection import connection, connection_options
from seedctl.cli.models import add_model_commands
from seedctl.cli.training import add_training_commands
from seedctl.corpus.manifest import (
    load_corpus_manifest,
    manifest_path,
)
from seedctl.corpus.transfer import pull_corpus, push_corpus
from seedctl.detectors.ultralytics import (
    DEFAULT_SEED,
    DEFAULT_VALIDATION_FRACTION,
    export_yolo_dataset,
)
from seedctl.worker.host.command import add_worker_commands


def _pull_corpus(args: argparse.Namespace) -> int:
    server_url, token = connection(args, "transfer")
    data_root = Path(args.data_root)
    report = pull_corpus(server_url, token, args.model, data_root, tag=args.tag)
    print(
        f"pulled {report.images} images of {report.model} into {data_root}: "
        f"{report.kept} kept, {report.downloaded} downloaded, "
        f"{report.replaced} replaced"
    )
    return 0


def _push_corpus(args: argparse.Namespace) -> int:
    server_url, token = connection(args, "transfer")
    report = push_corpus(
        server_url, token, args.model, Path(args.data_root), tag=args.tag
    )
    print(f"pushed {report.images} images of {report.model} to {server_url}")
    return 0


def _export_yolo(args: argparse.Namespace) -> int:
    data_root = Path(args.data_root)
    corpus = load_corpus_manifest(manifest_path(data_root, args.model, args.tag))
    manifest = export_yolo_dataset(
        corpus.annotated,
        corpus.classes,
        data_root,
        args.output,
        validation_fraction=args.validation_fraction,
        seed=args.seed,
        area=corpus.area,
    )
    print(f"exported {len(manifest['images'])} images to {args.output}")
    return 0


def _add_corpus_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--model", required=True, help="Workbench model ID")
    parser.add_argument("--tag", help="Limit the corpus to this tag name")
    parser.add_argument("--data-root", default="data")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="seedctl",
        description="Operate SeedBuddy Workers, model corpora, and detector training.",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    corpus = commands.add_parser("corpus", help="Transfer and export model corpora")
    corpus_commands = corpus.add_subparsers(dest="corpus_command", required=True)
    pull = corpus_commands.add_parser(
        "pull", help="Download a workbench corpus into a local data directory"
    )
    _add_corpus_options(pull)
    connection_options(pull, "transfer")
    pull.set_defaults(handler=_pull_corpus)
    push = corpus_commands.add_parser(
        "push", help="Upload a local corpus to a workbench"
    )
    _add_corpus_options(push)
    connection_options(push, "transfer")
    push.set_defaults(handler=_push_corpus)
    export_yolo = corpus_commands.add_parser(
        "export-yolo", help="Export the annotations as a YOLO dataset"
    )
    _add_corpus_options(export_yolo)
    export_yolo.add_argument("--output", required=True)
    export_yolo.add_argument(
        "--validation-fraction", type=float, default=DEFAULT_VALIDATION_FRACTION
    )
    export_yolo.add_argument("--seed", type=int, default=DEFAULT_SEED)
    export_yolo.set_defaults(handler=_export_yolo)

    add_model_commands(commands)
    add_training_commands(commands)
    add_worker_commands(commands)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        return args.handler(args)
    except (
        OSError,
        ValueError,
        RuntimeError,
        httpx.HTTPError,
    ) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
