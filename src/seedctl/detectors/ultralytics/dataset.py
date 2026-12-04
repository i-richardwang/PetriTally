from __future__ import annotations

import hashlib
import json
import os
import shutil
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypedDict

from seedctl.contracts.annotation import AnnotationInstance
from seedctl.contracts.coverage import ImageCoverage
from seedctl.contracts.inference import INFERENCE_MODES, InferenceMode
from seedctl.datasets.geometry import require_image_dimensions
from seedctl.datasets.manifest import AnnotatedImage, verified_blob
from seedctl.image_geometry.window import PixelWindow, coverage_window
from seedctl.io.files import atomic_directory, file_digest, verify_digest
from seedctl.io.image_io import CANONICAL_EXTENSION, image_shape

DEFAULT_VALIDATION_FRACTION = 0.2
DEFAULT_SEED = 0
DATASET_LAYOUT = 2


class DatasetSplitError(ValueError):
    pass


class YoloManifestImage(TypedDict):
    digest: str
    split: str
    image: str
    label: str
    instances: int
    window: dict[str, int]


class YoloDatasetManifest(TypedDict):
    layout_version: int
    class_names: list[str]
    mode: InferenceMode
    seed: int
    validation_fraction: float
    images: list[YoloManifestImage]


@dataclass(frozen=True)
class DatasetImage:
    digest: str
    width: int
    height: int
    instances: tuple[AnnotationInstance, ...]
    file_path: Path
    split: str | None
    coverage: ImageCoverage | None


def _label_rows(
    image: DatasetImage, window: PixelWindow, class_indices: dict[str, int]
) -> list[str]:
    rows = []
    for instance in image.instances:
        box = window.crop(instance.bbox)
        if box is None:
            continue
        center_x, center_y = box.center
        rows.append(
            f"{class_indices[instance.class_name]} "
            f"{center_x / window.width:.8f} "
            f"{center_y / window.height:.8f} "
            f"{box.width / window.width:.8f} "
            f"{box.height / window.height:.8f}"
        )
    return rows


def _link_or_copy(source: Path, destination: Path) -> None:
    try:
        os.link(source, destination)
    except OSError:  # Cross-device or filesystem without hard links.
        shutil.copy2(source, destination)


def assign_splits(
    images: Sequence[DatasetImage], validation_fraction: float, seed: int
) -> dict[str, str]:
    """Preserve recorded splits; deterministically assign the rest to fill the validation quota."""
    splits = {image.digest: image.split for image in images if image.split}
    unassigned = sorted(
        (image for image in images if image.split is None),
        key=lambda image: hashlib.sha256(f"{seed}:{image.digest}".encode()).hexdigest(),
    )
    if unassigned:
        recorded_val = sum(split == "val" for split in splits.values())
        recorded_train = len(splits) - recorded_val
        quota = round(len(images) * validation_fraction) - recorded_val
        quota = max(quota, 1 - recorded_val)
        quota = min(quota, len(unassigned) - (1 - min(recorded_train, 1)))
        for index, image in enumerate(unassigned):
            splits[image.digest] = "val" if index < quota else "train"
    return splits


def export_dataset_images(
    images: Sequence[DatasetImage],
    class_names: Sequence[str],
    output_dir: str | Path,
    *,
    mode: InferenceMode,
    validation_fraction: float = DEFAULT_VALIDATION_FRACTION,
    seed: int = DEFAULT_SEED,
    link_images: bool = False,
) -> YoloDatasetManifest:
    classes = tuple(class_names)
    class_indices = {name: index for index, name in enumerate(classes)}
    if not 0.0 < validation_fraction < 1.0:
        raise ValueError("Validation fraction must be between zero and one")
    if mode not in INFERENCE_MODES:
        raise ValueError(f"Unknown inference mode: {mode!r}")
    if mode == "whole_image" and any(image.coverage for image in images):
        raise ValueError("A whole_image export frames no image to a dish")

    splits = assign_splits(images, validation_fraction, seed)
    if set(splits.values()) != {"train", "val"}:
        raise DatasetSplitError("YOLO dataset requires both train and val images")
    manifest_images: list[YoloManifestImage] = []

    with atomic_directory(output_dir) as working:
        for image in sorted(images, key=lambda item: item.digest):
            split = splits[image.digest]
            source = image.file_path
            require_image_dimensions(
                image_shape(source), image.width, image.height, image.digest
            )
            window = (
                coverage_window(image.coverage, image.width, image.height)
                if image.coverage is not None
                else PixelWindow.whole(image.width, image.height)
            )

            image_destination = (
                working / "images" / split / f"{image.digest}{CANONICAL_EXTENSION}"
            )
            label_destination = working / "labels" / split / f"{image.digest}.txt"
            image_destination.parent.mkdir(parents=True, exist_ok=True)
            label_destination.parent.mkdir(parents=True, exist_ok=True)
            if link_images:
                _link_or_copy(source, image_destination)
            else:
                shutil.copy2(source, image_destination)
            rows = _label_rows(image, window, class_indices)
            label_destination.write_text(
                "".join(f"{row}\n" for row in rows), encoding="utf-8"
            )

            entry = YoloManifestImage(
                digest=image.digest,
                split=split,
                image=image_destination.relative_to(working).as_posix(),
                label=label_destination.relative_to(working).as_posix(),
                instances=len(rows),
                window=window.to_dict(),
            )
            manifest_images.append(entry)

        manifest = YoloDatasetManifest(
            layout_version=DATASET_LAYOUT,
            class_names=list(classes),
            mode=mode,
            seed=seed,
            validation_fraction=validation_fraction,
            images=manifest_images,
        )
        (working / "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        names = "".join(f"  {index}: {name}\n" for index, name in enumerate(classes))
        (working / "dataset.yaml").write_text(
            f"train: images/train\nval: images/val\nnames:\n{names}", encoding="utf-8"
        )
    return manifest


def read_export(dataset: Path) -> YoloDatasetManifest:
    manifest: YoloDatasetManifest = json.loads(
        (dataset / "manifest.json").read_text("utf-8")
    )
    if manifest.get("layout_version") != DATASET_LAYOUT:
        raise ValueError(
            "Prepare this dataset with the current exporter before training"
        )
    files = [dataset / "dataset.yaml"]
    files.extend(
        dataset / image[key]
        for image in manifest["images"]
        for key in ("image", "label")
    )
    for file in files:
        if not file.is_file():
            raise ValueError(f"Frozen dataset file is missing: {file}")
    return manifest


def export_yolo_dataset(
    annotated: Sequence[AnnotatedImage],
    class_names: Sequence[str],
    data_root: str | Path,
    output_dir: str | Path,
    *,
    mode: InferenceMode,
    validation_fraction: float = DEFAULT_VALIDATION_FRACTION,
    seed: int = DEFAULT_SEED,
) -> YoloDatasetManifest:
    images = [
        DatasetImage(
            digest=image.digest,
            width=image.width,
            height=image.height,
            instances=image.annotation.instances,
            split=image.split,
            file_path=verified_blob(data_root, image.digest),
            coverage=image.coverage,
        )
        for image in annotated
    ]
    return export_dataset_images(
        images,
        class_names,
        output_dir,
        validation_fraction=validation_fraction,
        seed=seed,
        mode=mode,
    )


def prepare_yolo_dataset(
    annotated: Sequence[AnnotatedImage],
    class_names: Sequence[str],
    data_root: str | Path,
    output_dir: Path,
    *,
    mode: InferenceMode,
    seed: int,
) -> Path:
    current = output_dir / f"layout-{DATASET_LAYOUT}"
    for directory in (current, output_dir):
        manifest_file = directory / "manifest.json"
        if not manifest_file.is_file():
            continue
        manifest = json.loads(manifest_file.read_text())
        version = manifest.get("layout_version")
        if version == DATASET_LAYOUT:
            read_export(directory)
            return directory / "dataset.yaml"
        if version is not None or directory == current:
            raise ValueError(f"Unsupported dataset layout: {version}")
        _migrate_export(
            manifest, annotated, class_names, data_root, output_dir, current, mode
        )
        return current / "dataset.yaml"
    export_yolo_dataset(
        annotated, class_names, data_root, current, mode=mode, seed=seed
    )
    return current / "dataset.yaml"


def _migrate_export(
    manifest: dict[str, Any],
    annotated: Sequence[AnnotatedImage],
    class_names: Sequence[str],
    data_root: str | Path,
    source: Path,
    destination: Path,
    mode: InferenceMode,
) -> None:
    """Atomically migrate a legacy export to DATASET_LAYOUT; cropped PNGs reuse original blobs."""
    if manifest["class_names"] != list(class_names) or manifest["mode"] != mode:
        raise ValueError("Saved export classes or mode differ from the fixed inputs")
    images = {image.digest: image for image in annotated}
    entries = manifest["images"]
    if len(entries) != len(images) or {entry["digest"] for entry in entries} != set(
        images
    ):
        raise ValueError("Saved export images differ from the fixed inputs")
    with atomic_directory(destination) as working:
        for entry in entries:
            image = images[entry["digest"]]
            expected = (
                coverage_window(image.coverage, image.width, image.height)
                if image.coverage
                else PixelWindow.whole(image.width, image.height)
            )
            window = (
                entry["window"]
                or PixelWindow.whole(image.width, image.height).to_dict()
            )
            if window != expected.to_dict() or entry["split"] not in ("train", "val"):
                raise ValueError("Saved export window or split cannot be preserved")
            old_image = source / entry["image"]
            original = (
                old_image
                if old_image.suffix == CANONICAL_EXTENSION
                else verified_blob(data_root, image.digest)
            )
            verify_digest(file_digest(original), image.digest)
            require_image_dimensions(
                image_shape(original), image.width, image.height, image.digest
            )
            image_path = (
                Path("images") / entry["split"] / f"{image.digest}{CANONICAL_EXTENSION}"
            )
            label_path = Path("labels") / entry["split"] / f"{image.digest}.txt"
            (working / image_path).parent.mkdir(parents=True, exist_ok=True)
            (working / label_path).parent.mkdir(parents=True, exist_ok=True)
            _link_or_copy(original, working / image_path)
            shutil.copy2(source / entry["label"], working / label_path)
            entry.update(
                image=image_path.as_posix(), label=label_path.as_posix(), window=window
            )
        manifest["layout_version"] = DATASET_LAYOUT
        (working / "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        shutil.copy2(source / "dataset.yaml", working / "dataset.yaml")
