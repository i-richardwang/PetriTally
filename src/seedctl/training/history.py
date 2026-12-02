"""Decode portable epoch journals and Ultralytics detection CSVs at the CLI boundary."""

from __future__ import annotations

import csv
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any, TextIO

from seedctl.contracts.validation import validate_wire_contract

CSV_METRICS = {
    "metrics/precision(B)": "precision",
    "metrics/recall(B)": "recall",
    "metrics/mAP50(B)": "map50",
    "metrics/mAP50-95(B)": "map50To95",
    "fitness": "fitness",
    "lr/pg0": "learningRate",
}
LOSS_NAMES = {
    "box_loss": "box",
    "cls_loss": "classification",
    "dfl_loss": "regression",
    "l1_loss": "regression",
}


def _csv_epoch(row: dict[str, str]) -> dict[str, Any]:
    report: dict[str, Any] = {"epoch": int(row["epoch"])}
    for column, key in CSV_METRICS.items():
        if row.get(column):
            report[key] = float(row[column])
    for split in ("train", "val"):
        losses: dict[str, float] = {}
        for name, key in LOSS_NAMES.items():
            value = row.get(f"{split}/{name}")
            if value:
                if key in losses:
                    raise ValueError(f"Ambiguous {split} {key} loss")
                losses[key] = float(value)
        if losses:
            report[split] = losses
    return report


def _csv_epochs(stream: TextIO, path: Path) -> Iterator[tuple[int, dict[str, Any]]]:
    reader = csv.reader(stream, strict=True)
    try:
        columns = [name.strip() for name in next(reader, [])]
        if "epoch" not in columns or len(columns) != len(set(columns)):
            raise ValueError("expected unique CSV columns including epoch")
        for row in reader:
            if row:
                cells = dict(zip(columns, (cell.strip() for cell in row), strict=True))
                yield reader.line_num, _csv_epoch(cells)
    except (ValueError, csv.Error) as error:
        raise ValueError(f"{path}:{reader.line_num}: {error}") from error


def _journal_epochs(stream: TextIO, path: Path) -> Iterator[tuple[int, dict[str, Any]]]:
    for line, row in enumerate(stream, 1):
        if row.strip():
            try:
                yield line, json.loads(row)
            except json.JSONDecodeError as error:
                raise ValueError(f"{path}:{line}: {error}") from error


def read_epochs(path: Path) -> list[dict[str, Any]]:
    """Read measured values and identify malformed records by file and line."""
    match path.suffix.lower():
        case ".csv":
            decode = _csv_epochs
        case ".jsonl":
            decode = _journal_epochs
        case _:
            raise ValueError(f"{path}: expected .csv or .jsonl")
    reports: list[dict[str, Any]] = []
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for line, report in decode(stream, path):
            validate_wire_contract("epoch-observation", report, f"{path}:{line}")
            reports.append(report)
    if not reports:
        raise ValueError(f"{path}: no epoch records")
    return reports
