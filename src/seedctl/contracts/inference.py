from __future__ import annotations

from typing import Literal

from seedctl.contracts.coverage import ModelArea

YOLO_IOU = 0.7

InferenceMode = Literal["whole_image", "dish"]
INFERENCE_MODES: tuple[InferenceMode, ...] = ("whole_image", "dish")


def inference_mode_for_area(area: ModelArea) -> InferenceMode:
    if area == "dish":
        return "dish"
    if area == "image":
        return "whole_image"
    raise ValueError(f"Unknown model area: {area!r}")
