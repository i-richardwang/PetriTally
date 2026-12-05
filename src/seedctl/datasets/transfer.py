from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote

import httpx

from seedctl.contracts.identifiers import RESOURCE_ID
from seedctl.contracts.validation import outbound
from seedctl.datasets.manifest import (
    MAX_DATASET_MANIFEST_BYTES,
    BlobError,
    DatasetManifest,
    ManifestImage,
    blob_path,
    encode_dataset_manifest,
    manifest_path,
    verified_blob,
)
from seedctl.io.files import atomic_file, verify_digest
from seedctl.io.http import authorized_client

MAX_IMAGE_BYTES = 64 * 1024 * 1024

TRANSFER_TIMEOUT = httpx.Timeout(120.0, read=None, write=None)


class DatasetTransferError(RuntimeError):
    pass


@dataclass(frozen=True)
class PullReport:
    dataset: str
    kept: int
    downloaded: int
    replaced: int

    @property
    def images(self) -> int:
        return self.kept + self.downloaded + self.replaced


@dataclass(frozen=True)
class PushReport:
    dataset: str
    images: int


def _dataset_url(dataset: str) -> str:
    if not RESOURCE_ID.fullmatch(dataset) and not (
        dataset == dataset.strip() and 1 <= len(dataset) <= 80
    ):
        raise DatasetTransferError(f"Invalid dataset name: {dataset}")
    return f"api/transfer/datasets/{quote(dataset, safe='')}"


def _image_url(digest: str) -> str:
    return f"api/transfer/images/{digest}"


def _bounded_chunks(
    client: httpx.Client, url: str, limit: int, excessive: str
) -> Iterator[bytes]:
    with client.stream("GET", url) as response:
        response.raise_for_status()
        declared = response.headers.get("content-length")
        if declared is not None and declared.isdigit() and int(declared) > limit:
            raise DatasetTransferError(excessive)
        received = 0
        for chunk in response.iter_bytes(chunk_size=64 * 1024):
            received += len(chunk)
            if received > limit:
                raise DatasetTransferError(excessive)
            yield chunk


def _bounded_get(client: httpx.Client, url: str, limit: int, excessive: str) -> bytes:
    return b"".join(_bounded_chunks(client, url, limit, excessive))


def _download_blob(client: httpx.Client, image: ManifestImage, target: Path) -> None:
    digest = image.digest
    checksum = hashlib.sha256()
    received = 0
    try:
        with atomic_file(target) as handle:
            for chunk in _bounded_chunks(
                client,
                _image_url(digest),
                MAX_IMAGE_BYTES,
                f"Image exceeds {MAX_IMAGE_BYTES} bytes: {digest}",
            ):
                received += len(chunk)
                checksum.update(chunk)
                handle.write(chunk)
            verify_digest(checksum.hexdigest(), digest)
            if received != image.bytes:
                raise DatasetTransferError(
                    f"Blob size differs from the manifest: {digest}"
                )
    finally:
        if not target.exists():
            try:
                target.parent.rmdir()
            except OSError:
                pass


def _manifest_blob(data_root: Path, image: ManifestImage) -> Path:
    path = verified_blob(data_root, image.digest)
    if path.stat().st_size != image.bytes:
        raise DatasetTransferError(
            f"Blob size differs from the manifest: {image.digest}"
        )
    return path


def _fetch_manifest(client: httpx.Client, dataset: str) -> DatasetManifest:
    contents = _bounded_get(
        client,
        _dataset_url(dataset),
        MAX_DATASET_MANIFEST_BYTES,
        f"Manifest exceeds {MAX_DATASET_MANIFEST_BYTES} bytes",
    )
    try:
        manifest = DatasetManifest.from_document(json.loads(contents))
    except (TypeError, ValueError) as error:
        raise DatasetTransferError(str(error)) from error
    if manifest.dataset.casefold() != dataset.casefold():
        raise DatasetTransferError(
            f"Manifest describes another dataset: {manifest.dataset}"
        )
    return manifest


def pull_dataset(
    server_url: str,
    token: str,
    dataset: str,
    output: str | Path,
    *,
    transport: httpx.BaseTransport | None = None,
) -> PullReport:
    root = Path(output)
    root.mkdir(parents=True, exist_ok=True)
    kept = downloaded = replaced = 0
    with authorized_client(
        server_url, token, timeout=TRANSFER_TIMEOUT, transport=transport
    ) as client:
        manifest = _fetch_manifest(client, dataset)
        for image in manifest.images:
            target = blob_path(root, image.digest)
            try:
                _manifest_blob(root, image)
            except (DatasetTransferError, BlobError):
                present = target.is_file()
                _download_blob(client, image, target)
                if present:
                    replaced += 1
                else:
                    downloaded += 1
            else:
                kept += 1
    with atomic_file(manifest_path(root, dataset)) as handle:
        handle.write(encode_dataset_manifest(manifest.to_dict()))
    return PullReport(dataset, kept, downloaded, replaced)


def _refused(response: httpx.Response) -> DatasetTransferError:
    try:
        message = response.json()["error"]
    except (ValueError, KeyError, TypeError):
        message = response.text
    return DatasetTransferError(f"Workbench refused the dataset: {message}")


def push_dataset(
    server_url: str,
    token: str,
    dataset: str,
    data_root: str | Path,
    *,
    transport: httpx.BaseTransport | None = None,
) -> PushReport:
    root = Path(data_root)
    source = manifest_path(root, dataset)
    try:
        document = outbound("dataset-manifest", json.loads(source.read_text()))
        manifest = DatasetManifest.decode(document, "manifest")
        manifest_bytes = encode_dataset_manifest(document)
    except FileNotFoundError as error:
        raise DatasetTransferError(f"No manifest for {dataset} in {root}") from error
    except (TypeError, ValueError) as error:
        raise DatasetTransferError(str(error)) from error
    if manifest.dataset.casefold() != dataset.casefold():
        raise DatasetTransferError(
            f"Manifest describes another dataset: {manifest.dataset}"
        )
    blobs = [_manifest_blob(root, image) for image in manifest.images]
    with authorized_client(
        server_url, token, timeout=TRANSFER_TIMEOUT, transport=transport
    ) as client:
        if manifest.dataset.casefold() != manifest.model_id.casefold():
            existing = client.get(_dataset_url(dataset))
            if (
                existing.status_code == 200
                and existing.json()["model"]["id"] == manifest.model_id
            ):
                raise DatasetTransferError(f"Tag {dataset} already exists there")
            if existing.status_code not in (200, 404, 409):
                existing.raise_for_status()
        for image, path in zip(manifest.images, blobs, strict=True):
            response = client.put(
                _image_url(image.digest),
                content=path.read_bytes(),
                headers={"Content-Type": "image/avif"},
            )
            if response.status_code == 400:
                raise _refused(response)
            response.raise_for_status()
        response = client.put(
            _dataset_url(manifest.dataset),
            content=manifest_bytes,
            headers={"Content-Type": "application/json"},
        )
        if response.status_code in (400, 409):
            raise _refused(response)
        response.raise_for_status()
    return PushReport(dataset, len(manifest.images))
