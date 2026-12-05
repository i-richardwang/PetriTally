import json
import math
from importlib.resources import files

from seedctl.contracts.validation import validate_wire_contract

DISH_RECIPE = json.loads(
    files("seedctl.contracts").joinpath("dish-recipe.json").read_text(encoding="utf-8")
)
validate_wire_contract("dish-recipe", DISH_RECIPE, "dish recipe")


def thumbnail_geometry(width: int, height: int) -> tuple[float, int, int]:
    """Use half-up rounding to match the server's thumbnail dimensions."""
    scale = min(1, DISH_RECIPE["thumbnailLongEdge"] / max(width, height))
    return (
        scale,
        max(1, math.floor(width * scale + 0.5)),
        max(1, math.floor(height * scale + 0.5)),
    )
