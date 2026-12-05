from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from seedctl.contracts.annotation import BoundingBox, validate_instances
from seedctl.contracts.coverage import ImageCoverage

DETECTION_SCHEMA_VERSION = 1


@dataclass(frozen=True)
class RuntimeDescriptor:
    fingerprint: str

    def to_dict(self) -> dict[str, str]:
        return {
            "fingerprint": self.fingerprint,
        }


@dataclass(frozen=True)
class DetectionProducer:
    model_version_id: str
    artifact_digest: str
    runtime: RuntimeDescriptor

    def to_dict(self) -> dict[str, object]:
        return {
            "modelVersionId": self.model_version_id,
            "artifactDigest": self.artifact_digest,
            "runtime": self.runtime.to_dict(),
        }


@dataclass(frozen=True)
class DetectionInstance:
    instance_id: str
    class_name: str
    bbox: BoundingBox
    score: float

    def to_dict(self) -> dict[str, object]:
        return {
            "id": self.instance_id,
            "class": self.class_name,
            "bbox": {
                "x": self.bbox.x,
                "y": self.bbox.y,
                "width": self.bbox.width,
                "height": self.bbox.height,
            },
            "score": self.score,
        }


@dataclass(frozen=True)
class DetectionResult:
    digest: str
    width: int
    height: int
    producer: DetectionProducer
    instances: tuple[DetectionInstance, ...]

    def require_image(self, digest: str) -> None:
        if self.digest != digest:
            raise ValueError("detection describes another image")

    @classmethod
    def decode(cls, payload: dict[str, Any], context: str) -> DetectionResult:
        image = payload["image"]
        producer = _producer(payload["producer"])
        instances = tuple(_instance(raw) for raw in payload["instances"])
        validate_instances(instances, image["width"], image["height"], context)

        return cls(
            digest=image["digest"],
            width=image["width"],
            height=image["height"],
            producer=producer,
            instances=instances,
        )

    def to_dict(self) -> dict[str, object]:
        document: dict[str, object] = {
            "schemaVersion": DETECTION_SCHEMA_VERSION,
            "image": {
                "digest": self.digest,
                "width": self.width,
                "height": self.height,
            },
            "producer": self.producer.to_dict(),
            "instances": [instance.to_dict() for instance in self.instances],
        }
        return document


class Detector(Protocol):
    """Detector contract; returned boxes are always in full-image pixel coordinates."""

    @property
    def runtime(self) -> RuntimeDescriptor: ...

    @property
    def artifact_digest(self) -> str: ...

    def predict(
        self,
        image_path: Path,
        digest: str,
        producer: DetectionProducer,
        coverage: ImageCoverage | None,
    ) -> DetectionResult: ...


def adapter_fingerprint(seed: bytes, paths: Mapping[str, Path]) -> str:
    digest = hashlib.sha256(seed)
    for name, path in paths.items():
        digest.update(b"\0")
        digest.update(name.encode())
        digest.update(b"\0")
        digest.update(path.read_bytes())
    return digest.hexdigest()


def _runtime(descriptor: dict[str, Any]) -> RuntimeDescriptor:
    return RuntimeDescriptor(
        fingerprint=descriptor["fingerprint"],
    )


def _producer(producer: dict[str, Any]) -> DetectionProducer:
    return DetectionProducer(
        model_version_id=producer["modelVersionId"],
        artifact_digest=producer["artifactDigest"],
        runtime=_runtime(producer["runtime"]),
    )


def _instance(instance: dict[str, Any]) -> DetectionInstance:
    raw_bbox = instance["bbox"]
    return DetectionInstance(
        instance_id=instance["id"],
        class_name=instance["class"],
        bbox=BoundingBox(
            x=raw_bbox["x"],
            y=raw_bbox["y"],
            width=raw_bbox["width"],
            height=raw_bbox["height"],
        ),
        score=instance["score"],
    )
