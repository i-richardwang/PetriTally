from pathlib import Path

import pytest
from conftest import (
    annotation_document,
    encoded_image,
    manifest_entry,
    write_blob,
    write_manifest,
)

from seedctl.cli import main
from seedctl.io.image_io import CANONICAL_EXTENSION


def _pulled_corpus(data_root: Path, count: int = 1) -> list[str]:
    digests = [
        write_blob(data_root, encoded_image(variant=variant))
        for variant in range(count)
    ]
    write_manifest(data_root, "seeds", [manifest_entry(digest) for digest in digests])
    return digests


@pytest.mark.parametrize("command", ["pull", "push"])
def test_corpus_transfer_requires_server_and_token(
    command: str,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("SEEDBUDDY_SERVER_URL", raising=False)
    monkeypatch.delenv("SEEDBUDDY_API_KEY", raising=False)

    exit_code = main(
        [
            "corpus",
            command,
            "--model",
            "seeds",
            "--data-root",
            str(tmp_path / "data"),
        ]
    )

    assert exit_code == 2
    error = capsys.readouterr().err
    assert "SEEDBUDDY_SERVER_URL" in error
    assert "SEEDBUDDY_API_KEY" in error


def test_export_yolo_reads_the_pulled_corpus_manifest(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data_root = tmp_path / "data"
    images = []
    for variant in range(2):
        digest = write_blob(data_root, encoded_image(variant=variant))
        images.append(
            manifest_entry(
                digest,
                split=("train" if variant == 0 else "val"),
                annotation=annotation_document(digest, []),
            )
        )
    write_manifest(data_root, "seeds", images)
    output = tmp_path / "yolo"

    exit_code = main(
        [
            "corpus",
            "export-yolo",
            "--model",
            "seeds",
            "--data-root",
            str(data_root),
            "--output",
            str(output),
        ]
    )

    assert exit_code == 0
    assert "exported 2 images" in capsys.readouterr().out
    exported = sorted(
        path.name for path in (output / "images").rglob(f"*{CANONICAL_EXTENSION}")
    )
    assert exported == sorted(
        f"{image['digest']}{CANONICAL_EXTENSION}" for image in images
    )
