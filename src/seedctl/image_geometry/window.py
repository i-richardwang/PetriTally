from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import numpy as np

from seedctl.contracts.annotation import BoundingBox
from seedctl.contracts.coverage import ImageCoverage


@dataclass(frozen=True)
class PixelWindow:
    x: int
    y: int
    width: int
    height: int

    @classmethod
    def whole(cls, width: int, height: int) -> PixelWindow:
        return cls(0, 0, width, height)

    @property
    def right(self) -> int:
        return self.x + self.width

    @property
    def bottom(self) -> int:
        return self.y + self.height

    def to_dict(self) -> dict[str, int]:
        return {"x": self.x, "y": self.y, "width": self.width, "height": self.height}

    def of(self, pixels: np.ndarray) -> np.ndarray:
        return pixels[self.y : self.bottom, self.x : self.right]

    def holds(self, x: Any, y: Any) -> Any:
        return (x >= self.x) & (x < self.right) & (y >= self.y) & (y < self.bottom)

    def crop(self, box: BoundingBox) -> BoundingBox | None:
        left = max(box.x, float(self.x))
        top = max(box.y, float(self.y))
        right = min(box.x + box.width, float(self.right))
        bottom = min(box.y + box.height, float(self.bottom))
        if right <= left or bottom <= top:
            return None
        return BoundingBox(left - self.x, top - self.y, right - left, bottom - top)

    def restore(self, box: BoundingBox) -> BoundingBox:
        return BoundingBox(box.x + self.x, box.y + self.y, box.width, box.height)


def coverage_window(coverage: ImageCoverage, width: int, height: int) -> PixelWindow:
    """Square dish window in whole pixels, clipped to image bounds; rounds outward to match the server."""
    left = max(0, math.floor(coverage.x - coverage.reach))
    top = max(0, math.floor(coverage.y - coverage.reach))
    right = min(width, math.ceil(coverage.x + coverage.reach))
    bottom = min(height, math.ceil(coverage.y + coverage.reach))
    if right <= left or bottom <= top:
        raise ValueError("Dish coverage lies outside the image")
    return PixelWindow(left, top, right - left, bottom - top)
