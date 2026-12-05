from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any, Protocol

from seedctl.contracts.coverage import ModelArea
from seedctl.contracts.validation import validate_wire_contract
from seedctl.io.files import atomic_directory, file_digest

BUNDLE_SCHEMA_VERSION = 1


class TrainingPublication(Protocol):
    @property
    def best_weights(self) -> Path: ...

    @property
    def summary(self) -> Path: ...

    @property
    def context(self) -> dict[str, Any]: ...


def weights_descriptor(weights: Path) -> dict[str, Any]:
    return {"digest": file_digest(weights), "bytes": weights.stat().st_size}


def validate_bundle(document: Any, weights: Path) -> dict[str, Any]:
    validate_wire_contract("model-bundle", document, "model bundle")
    selected_epoch = document["provenance"]["selectedEpoch"]
    if (
        selected_epoch is not None
        and selected_epoch > document["training"]["parameters"]["epochs"]
    ):
        raise ValueError("Selected epoch exceeds the planned training length")
    if weights_descriptor(weights) != document["weights"]:
        raise ValueError("Model weights differ from bundle digest or size")
    return document


def read_bundle(directory: Path) -> tuple[dict[str, Any], Path]:
    weights = directory / "weights.pt"
    document = json.loads((directory / "bundle.json").read_text(encoding="utf-8"))
    return validate_bundle(document, weights), weights


def write_bundle(
    weights: Path,
    document: dict[str, Any],
    output: Path,
    *,
    history: dict[str, Any] | None = None,
) -> Path:
    with atomic_directory(output) as temporary:
        if history is not None:
            validate_wire_contract("training-history", history, "training history")
            (temporary / "history.json").write_text(
                json.dumps(history, allow_nan=False) + "\n", encoding="utf-8"
            )
        shutil.copyfile(weights, temporary / "weights.pt")
        (temporary / "bundle.json").write_text(
            json.dumps(document, indent=2) + "\n", encoding="utf-8"
        )
    return output


def training_completion(result: TrainingPublication, area: ModelArea) -> dict[str, Any]:
    publication = json.loads(result.summary.read_text(encoding="utf-8"))
    inference = dict(publication["inference"])
    if inference.pop("ready") is not True:
        raise ValueError("Training produced no usable validation signal")
    return {
        "weights": weights_descriptor(result.best_weights),
        "inference": {**inference, "area": area},
        "validation": publication["validation"],
        "selectedEpoch": result.context.get("selectedEpoch"),
    }


def training_bundle(
    result: TrainingPublication,
    classes: list[str],
    provenance: dict[str, Any],
    *,
    area: ModelArea,
) -> dict[str, Any]:
    completion = training_completion(result, area)
    document = {
        "schemaVersion": BUNDLE_SCHEMA_VERSION,
        "classes": classes,
        "weights": completion["weights"],
        "inference": completion["inference"],
        "validation": completion["validation"],
        "training": json.loads(result.summary.read_text(encoding="utf-8"))["training"],
        "provenance": {
            **provenance,
            **result.context,
            "selectedEpoch": completion["selectedEpoch"],
        },
    }
    return validate_bundle(document, result.best_weights)


def training_provenance(
    *,
    fingerprint: str | None,
    snapshot_id: str | None,
    corpus_description: str,
    train_digests: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "corpus": {
            "fingerprint": fingerprint,
            "snapshotId": snapshot_id,
            "description": corpus_description,
            **(
                {"trainDigests": sorted(set(train_digests))}
                if train_digests is not None
                else {}
            ),
        },
        "selectedEpoch": None,
    }
