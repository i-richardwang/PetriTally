from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

import httpx

from seedctl.cli.connection import connection, connection_options
from seedctl.cli.models import add_model_commands
from seedctl.cli.output import json_output
from seedctl.cli.training import add_training_commands
from seedctl.contracts.inference import inference_mode_for_area
from seedctl.corpus.manifest import (
    CorpusManifest,
    load_corpus_manifest,
    manifest_path,
    verified_blob,
)
from seedctl.corpus.transfer import pull_corpus, push_corpus
from seedctl.detectors.traditional.artifacts import (
    create_image_artifacts,
    write_image_artifacts,
)
from seedctl.detectors.traditional.config import (
    DEFAULT_PIPELINE_CONFIG,
    PipelineConfig,
)
from seedctl.detectors.traditional.detector import TRADITIONAL_CLASS
from seedctl.detectors.traditional.scoring import (
    DEFAULT_MODEL,
    CandidateModel,
    load_candidate_model,
    write_candidate_model,
)
from seedctl.detectors.traditional.training import (
    PreparedImage,
    evaluate_candidate_model,
    evaluate_proposals,
    prepare_images,
    train_candidate_model,
)
from seedctl.detectors.ultralytics import (
    DEFAULT_SEED,
    DEFAULT_VALIDATION_FRACTION,
    export_yolo_dataset,
)
from seedctl.io.files import atomic_directory
from seedctl.worker.host.command import add_worker_commands


def _pipeline_config(path: str | None) -> PipelineConfig:
    return PipelineConfig.from_json(path) if path else DEFAULT_PIPELINE_CONFIG


def _candidate_model(path: str | None) -> CandidateModel:
    return load_candidate_model(path) if path else DEFAULT_MODEL


def _model_identity(model: CandidateModel) -> dict[str, str]:
    return {"name": model.name, "fingerprint": model.fingerprint}


def _traditional_manifest(path: Path) -> CorpusManifest:
    manifest = load_corpus_manifest(path)
    if TRADITIONAL_CLASS not in manifest.classes:
        raise ValueError(
            f"Traditional recognition requires a corpus that declares {TRADITIONAL_CLASS}"
        )
    return manifest


def _recognize(args: argparse.Namespace) -> int:
    data_root = Path(args.data_root)
    manifest = _traditional_manifest(manifest_path(data_root, args.model, args.tag))
    inputs = [verified_blob(data_root, image.digest) for image in manifest.images]
    if not inputs:
        raise ValueError(f"{args.model} holds no images")
    config = _pipeline_config(args.config)
    model = _candidate_model(args.candidate_model)
    output_dir = Path(args.output)
    rows: list[dict[str, str | int]] = []
    with atomic_directory(output_dir) as working:
        for image_path in inputs:
            artifacts = create_image_artifacts(image_path, config=config, model=model)
            write_image_artifacts(artifacts, working)
            rows.append({"image": str(image_path), "count": artifacts.result.count})
            print(f"{image_path}: {artifacts.result.count}")

        with (working / "counts.csv").open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=["image", "count"])
            writer.writeheader()
            writer.writerows(rows)
    return 0


def _prepared_images(
    args: argparse.Namespace, config: PipelineConfig
) -> list[PreparedImage]:
    data_root = Path(args.data_root)
    source = manifest_path(data_root, args.model, args.tag)
    annotated = _traditional_manifest(source).annotated
    if not annotated:
        raise ValueError("No annotations found")
    return prepare_images(
        [image.annotation for image in annotated],
        data_root,
        config,
    )


def _evaluate_traditional(args: argparse.Namespace) -> int:
    config = _pipeline_config(args.config)
    images = _prepared_images(args, config)
    model = _candidate_model(args.candidate_model)
    report = {
        "model": _model_identity(model),
        "proposal": evaluate_proposals(images).to_dict(),
        "detection": evaluate_candidate_model(model, images, config).to_dict(),
    }
    json_output(report)
    return 0


def _train_candidate_scoring(args: argparse.Namespace) -> int:
    config = _pipeline_config(args.config)
    images = _prepared_images(args, config)
    base_model = _candidate_model(args.base_model)
    trained = train_candidate_model(images, base_model, config)
    output = Path(args.output)
    with atomic_directory(output) as working:
        model_path = working / "model.json"
        config_path = working / "config.json"
        report_path = working / "report.json"
        write_candidate_model(trained.model, model_path)
        config_path.write_text(
            json.dumps(trained.config.to_dict(), indent=2) + "\n",
            encoding="utf-8",
        )
        report_path.write_text(
            json.dumps(
                {
                    "base_model": _model_identity(base_model),
                    "model": _model_identity(trained.model),
                    "config": trained.config.to_dict(),
                    "training_set": [
                        {
                            "digest": image.annotation.digest,
                            "instances": len(image.boxes),
                        }
                        for image in images
                    ],
                    **trained.report.to_dict(),
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
    print(output / "model.json")
    print(output / "config.json")
    print(output / "report.json")
    return 0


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
        mode=inference_mode_for_area(corpus.area),
    )
    print(f"exported {len(manifest['images'])} images to {args.output}")
    return 0


def _add_pipeline_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--config", help="JSON file overriding pipeline parameters")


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

    recognize = commands.add_parser(
        "recognize", help="Recognize the images of a pulled corpus"
    )
    _add_corpus_options(recognize)
    recognize.add_argument("-o", "--output", required=True)
    recognize.add_argument("--candidate-model", help="Candidate model JSON")
    _add_pipeline_options(recognize)
    recognize.set_defaults(handler=_recognize)

    traditional = commands.add_parser(
        "traditional", help="Evaluate and train candidate scoring"
    )
    traditional_commands = traditional.add_subparsers(
        dest="traditional_command", required=True
    )

    evaluate = traditional_commands.add_parser(
        "evaluate", help="Evaluate a model on the annotations"
    )
    _add_corpus_options(evaluate)
    _add_pipeline_options(evaluate)
    evaluate.add_argument("--candidate-model", help="Candidate model JSON")
    evaluate.set_defaults(handler=_evaluate_traditional)

    train = traditional_commands.add_parser(
        "train", help="Train a model from the annotations"
    )
    _add_corpus_options(train)
    _add_pipeline_options(train)
    train.add_argument("--base-model", help="Candidate model used as the prior")
    train.add_argument(
        "--output",
        required=True,
        help="New training artifact directory",
    )
    train.set_defaults(handler=_train_candidate_scoring)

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
