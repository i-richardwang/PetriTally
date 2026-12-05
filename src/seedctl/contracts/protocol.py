"""Worker protocol revision and header generated from the web workbench."""

from __future__ import annotations

import json
from importlib.resources import files

_PROTOCOL = json.loads(
    files("seedctl.contracts")
    .joinpath("worker-protocol.json")
    .read_text(encoding="utf-8")
)

WORKER_PROTOCOL: int = _PROTOCOL["revision"]
WORKER_PROTOCOL_HEADER: str = _PROTOCOL["header"]

WORKER_SESSION_HEADER: str = _PROTOCOL["sessionHeader"]
WORKER_ATTEMPT_HEADER: str = _PROTOCOL["attemptHeader"]

HOST_PROTOCOL: int = json.loads(
    files("seedctl.contracts")
    .joinpath("host-protocol.json")
    .read_text(encoding="utf-8")
)["hostProtocol"]
