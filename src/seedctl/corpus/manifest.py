from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

from seedctl.contracts.annotation import AnnotationDocument
from seedctl.contracts.annotation_set import ImageDocuments, validate_annotation_set
from seedctl.contracts.coverage import (
    ImageCoverage,
    ModelArea,
    decode_coverage,
    validate_framing,
)
from seedctl.contracts.identifiers import RESOURCE_ID
from seedctl.contracts.validation import validate_wire_contract
from seedctl.detectors.contract import DetectionResult
from seedctl.io.files import file_digest, verify_digest

MANIFEST_SCHEMA_VERSION = 1
MAX_CORPUS_MANIFEST_BYTES = 16 * 1024 * 1024


@dataclass(frozen=True)
class ManifestImage:
    digest: str
    width: int
    height: int
    filename: str
    bytes: int
    split: Literal["train", "val"]
    coverage: ImageCoverage | None
    detection: DetectionResult | None
    annotation: AnnotationDocument | None
    unclear: bool

    def to_dict(self) -> dict[str, object]:
        return {
            "digest": self.digest,
            "width": self.width,
            "height": self.height,
            "filename": self.filename,
            "bytes": self.bytes,
            "split": self.split,
            "coverage": None if self.coverage is None else self.coverage.to_dict(),
            "detection": None if self.detection is None else self.detection.to_dict(),
            "annotation": (
                None if self.annotation is None else self.annotation.to_dict()
            ),
            "unclear": self.unclear,
        }


@dataclass(frozen=True)
class AnnotatedImage(ManifestImage):
    annotation: AnnotationDocument


@dataclass(frozen=True)
class CorpusManifest:
    model_id: str
    classes: tuple[str, ...]
    area: ModelArea
    tag: str | None
    images: tuple[ManifestImage, ...]

    @classmethod
    def from_document(cls, value: Any, context: str = "manifest") -> CorpusManifest:
        validate_wire_contract("corpus-manifest", value, context)
        return cls.decode(value, context)

    @classmethod
    def decode(cls, value: Any, context: str) -> CorpusManifest:
        model = value["model"]
        model_id = model["id"]
        classes = tuple(model["classes"])
        area: ModelArea = model["area"]
        images = tuple(
            _image(raw, f"{context}.images[{i}]")
            for i, raw in enumerate(value["images"])
        )
        validate_annotation_set(
            (
                ImageDocuments(
                    image.digest,
                    image.width,
                    image.height,
                    {"detection": image.detection, "annotation": image.annotation},
                )
                for image in images
            ),
            classes,
            context,
        )
        validate_framing(area, (image.coverage for image in images), context)
        return cls(
            tag=normalize_tag(value["tag"]),
            model_id=model_id,
            classes=classes,
            area=area,
            images=images,
        )

    @property
    def annotated(self) -> tuple[AnnotatedImage, ...]:
        return tuple(
            AnnotatedImage(
                digest=image.digest,
                width=image.width,
                height=image.height,
                filename=image.filename,
                bytes=image.bytes,
                split=image.split,
                coverage=image.coverage,
                detection=image.detection,
                annotation=image.annotation,
                unclear=image.unclear,
            )
            for image in self.images
            if image.annotation is not None
        )

    def to_dict(self) -> dict[str, object]:
        return {
            "schemaVersion": MANIFEST_SCHEMA_VERSION,
            "model": {
                "id": self.model_id,
                "classes": list(self.classes),
                "area": self.area,
            },
            "tag": self.tag,
            "images": [image.to_dict() for image in self.images],
        }


class BlobError(RuntimeError):
    pass


def blob_path(data_root: str | Path, digest: str) -> Path:
    return Path(data_root) / "blobs" / digest[:2] / digest


def verified_blob(data_root: str | Path, digest: str) -> Path:
    path = blob_path(data_root, digest)
    try:
        verify_digest(file_digest(path), digest)
    except FileNotFoundError as error:
        raise BlobError(f"Blob is missing from the data root: {digest}") from error
    except ValueError as error:
        raise BlobError(str(error)) from error
    return path


def _portable_stem(name: str) -> str:
    encoded = quote(name, safe="!'()*")
    if re.match(
        r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", encoded, re.IGNORECASE
    ):
        # A literal percent is encoded as %25, so this escape cannot collide.
        encoded = f"%{ord(encoded[0]):02X}{encoded[1:]}"
    if len(f"{encoded}.json") <= 200:
        return encoded
    prefix = re.sub(r"%[0-9A-F]?$", "", encoded[:160])
    suffix = hashlib.sha256(name.encode("utf-8")).hexdigest()[:16]
    return f"{prefix}-{suffix}"


def normalize_tag(tag: str | None) -> str | None:
    if tag is None:
        return None
    if not isinstance(tag, str):
        raise TypeError(f"Invalid tag name: {tag!r}")
    trimmed = tag.strip()
    if not trimmed or len(trimmed) > 80:
        raise ValueError(f"Invalid tag name: {tag!r}")
    return trimmed


def archive_filename(model: str, tag: str | None = None) -> str:
    tag = normalize_tag(tag)
    stem = _portable_stem(model if tag is None else f"{model}-{tag}")
    return f"{stem}.zip"


def manifest_path(data_root: str | Path, model: str, tag: str | None = None) -> Path:
    if not isinstance(model, str) or not RESOURCE_ID.fullmatch(model):
        raise ValueError(f"Invalid model ID: {model}")
    tag = normalize_tag(tag)
    root = Path(data_root) / "corpora" / _portable_stem(model)
    return (
        root / "corpus.json"
        if tag is None
        else root / "tags" / f"{_portable_stem(tag.lower())}.json"
    )


def _image(value: Any, context: str) -> ManifestImage:
    detection = None
    if value["detection"] is not None:
        detection = DetectionResult.decode(value["detection"], f"{context}.detection")
    annotation = (
        None
        if value["annotation"] is None
        else AnnotationDocument.decode(value["annotation"], f"{context}.annotation")
    )
    return ManifestImage(
        digest=value["digest"],
        width=value["width"],
        height=value["height"],
        filename=value["filename"],
        bytes=value["bytes"],
        split=value["split"],
        coverage=decode_coverage(value["coverage"], f"{context}.coverage"),
        detection=detection,
        annotation=annotation,
        unclear=value["unclear"],
    )


def encode_corpus_manifest(document: dict[str, Any]) -> bytes:
    encoded = (
        json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode("utf-8")
    if len(encoded) > MAX_CORPUS_MANIFEST_BYTES:
        raise ValueError(f"Manifest exceeds {MAX_CORPUS_MANIFEST_BYTES} bytes")
    return encoded


def load_corpus_manifest(path: str | Path) -> CorpusManifest:
    source = Path(path)
    return CorpusManifest.from_document(
        json.loads(source.read_text(encoding="utf-8")), str(source)
    )


def check_manifest_scope(manifest: CorpusManifest, model: str, tag: str | None) -> None:
    if manifest.model_id != model:
        raise ValueError(f"Manifest describes another model: {manifest.model_id}")
    tag = normalize_tag(tag)
    if (manifest.tag.lower() if manifest.tag is not None else None) != (
        tag.lower() if tag is not None else None
    ):
        raise ValueError(f"Manifest describes another tag: {manifest.tag}")


def load_scoped_corpus_manifest(
    data_root: str | Path, model: str, tag: str | None
) -> CorpusManifest:
    manifest = load_corpus_manifest(manifest_path(data_root, model, tag))
    check_manifest_scope(manifest, model, tag)
    return manifest
