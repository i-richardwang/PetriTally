import json
import math
from pathlib import Path

import pytest
from conftest import decode_annotation, decode_detection

from seedctl.contracts.annotation import BoundingBox
from seedctl.contracts.validation import validate_wire_contract
from seedctl.detectors.contract import (
    DetectionInstance,
    DetectionProducer,
    DetectionResult,
    RuntimeDescriptor,
)

CONTRACT_FIXTURE = Path(__file__).parent / "fixtures" / "contracts" / "detection.json"
PRODUCER = DetectionProducer(
    model_version_id="set.yolo-v1",
    artifact_digest="a" * 64,
    runtime=RuntimeDescriptor(fingerprint="b" * 64),
)


def test_shared_detection_contract() -> None:
    document = DetectionResult(
        digest="c" * 64,
        width=100,
        height=80,
        producer=PRODUCER,
        instances=(
            DetectionInstance("seed-1", "seed", BoundingBox(10, 20, 8, 6), 0.9),
        ),
    ).to_dict()
    fixture = json.loads(CONTRACT_FIXTURE.read_text(encoding="utf-8"))
    assert document == fixture
    assert decode_detection(fixture).to_dict() == fixture


def test_parser_rejects_unknown_contract_fields() -> None:
    document = json.loads(CONTRACT_FIXTURE.read_text(encoding="utf-8"))
    document["unexpected"] = True
    with pytest.raises(ValueError, match="detection.*shared contract"):
        validate_wire_contract("detection-result", document, "detection")


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        (
            {
                "instances": [
                    DetectionInstance(
                        "seed", "seed", BoundingBox(0, 0, 1, 1), math.inf
                    ).to_dict()
                ]
            },
            r"instances\[0\].score must be finite",
        ),
        (
            {
                "instances": [
                    DetectionInstance(
                        "seed", "seed", BoundingBox(0, 0, 1, 1), 1.1
                    ).to_dict()
                ]
            },
            r"instances\[0\].score.*shared contract",
        ),
        (
            {"image": {"digest": "images/set/example.jpg", "width": 100, "height": 80}},
            "image.digest.*shared contract",
        ),
    ],
)
def test_contract_rejects_values_the_web_cannot_accept(change, reason) -> None:
    document = json.loads(CONTRACT_FIXTURE.read_text())
    with pytest.raises(ValueError, match=reason):
        validate_wire_contract("detection-result", {**document, **change}, "detection")


@pytest.mark.parametrize(
    "decode, fixture",
    [(decode_detection, "detection.json"), (decode_annotation, "annotation.json")],
)
@pytest.mark.parametrize("duplicate", [False, True])
def test_instance_semantics_share_context_and_messages(decode, fixture, duplicate):
    document = json.loads((CONTRACT_FIXTURE.parent / fixture).read_text())
    if duplicate:
        document["instances"] *= 2
        reason = r"custom.instances\[1\].id is a duplicate"
    else:
        document["instances"][0]["bbox"]["x"] = 99
        reason = r"custom.instances\[0\].bbox exceeds image bounds"
    with pytest.raises(ValueError, match=reason):
        decode(document, "custom")


def test_execution_failure_is_not_a_detection_document() -> None:
    failure = {
        "schemaVersion": 1,
        "image": {"digest": "c" * 64},
        "producer": PRODUCER.to_dict(),
        "error": "transport failed",
    }
    with pytest.raises(ValueError, match="shared contract"):
        validate_wire_contract("detection-result", failure, "detection")


def test_detection_must_describe_the_source_image():
    fixture = json.loads(CONTRACT_FIXTURE.read_text())
    result = decode_detection(fixture)
    with pytest.raises(ValueError, match="describes another image"):
        result.require_image("d" * 64)
    result.require_image("c" * 64)
