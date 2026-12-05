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
from seedctl.corpus.manifest import (
    MAX_CORPUS_MANIFEST_BYTES,
    BlobError,
    CorpusManifest,
    ManifestImage,
    blob_path,
    encode_corpus_manifest,
    manifest_path,
    normalize_tag,
    verified_blob,
)
from seedctl.io.files import atomic_file, verify_digest
from seedctl.io.http import authorized_client

MAX_IMAGE_BYTES = 64 * 1024 * 1024

TRANSFER_TIMEOUT = httpx.Timeout(120.0, read=None, write=None)


class CorpusTransferError(RuntimeError):
    pass


@dataclass(frozen=True)
class PullReport:
    model: str
    tag: str | None
    kept: int
    downloaded: int
    replaced: int

    @property
    def images(self) -> int:
        return self.kept + self.downloaded + self.replaced


@dataclass(frozen=True)
class PushReport:
    model: str
    tag: str | None
    images: int


def _model_url(model: str, tag: str | None = None) -> str:
    if not RESOURCE_ID.fullmatch(model):
        raise CorpusTransferError(f"Invalid model ID: {model}")
    url = f"api/transfer/models/{model}"
    return url if tag is None else f"{url}?tag={quote(tag, safe='')}"


def _clean_tag(tag: str | None) -> str | None:
    try:
        return normalize_tag(tag)
    except (TypeError, ValueError) as error:
        raise CorpusTransferError(str(error)) from error


def _check_scope(manifest: CorpusManifest, model: str, tag: str | None) -> None:
    if manifest.model_id != model:
        raise CorpusTransferError(
            f"Manifest describes another model: {manifest.model_id}"
        )
    if (manifest.tag.casefold() if manifest.tag is not None else None) != (
        tag.casefold() if tag is not None else None
    ):
        raise CorpusTransferError(f"Manifest describes another tag: {manifest.tag}")


def _image_url(digest: str) -> str:
    return f"api/transfer/images/{digest}"


def _bounded_chunks(
    client: httpx.Client, url: str, limit: int, excessive: str
) -> Iterator[bytes]:
    with client.stream("GET", url) as response:
        response.raise_for_status()
        declared = response.headers.get("content-length")
        if declared is not None and declared.isdigit() and int(declared) > limit:
            raise CorpusTransferError(excessive)
        received = 0
        for chunk in response.iter_bytes(chunk_size=64 * 1024):
            received += len(chunk)
            if received > limit:
                raise CorpusTransferError(excessive)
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
                raise CorpusTransferError(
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
        raise CorpusTransferError(
            f"Blob size differs from the manifest: {image.digest}"
        )
    return path


def _fetch_manifest(
    client: httpx.Client, model: str, tag: str | None
) -> CorpusManifest:
    contents = _bounded_get(
        client,
        _model_url(model, tag),
        MAX_CORPUS_MANIFEST_BYTES,
        f"Manifest exceeds {MAX_CORPUS_MANIFEST_BYTES} bytes",
    )
    try:
        manifest = CorpusManifest.from_document(json.loads(contents))
    except (TypeError, ValueError) as error:
        raise CorpusTransferError(str(error)) from error
    _check_scope(manifest, model, tag)
    return manifest


def pull_corpus(
    server_url: str,
    token: str,
    model: str,
    output: str | Path,
    *,
    tag: str | None = None,
    transport: httpx.BaseTransport | None = None,
) -> PullReport:
    tag = _clean_tag(tag)
    root = Path(output)
    root.mkdir(parents=True, exist_ok=True)
    kept = downloaded = replaced = 0
    with authorized_client(
        server_url, token, timeout=TRANSFER_TIMEOUT, transport=transport
    ) as client:
        manifest = _fetch_manifest(client, model, tag)
        for image in manifest.images:
            target = blob_path(root, image.digest)
            try:
                _manifest_blob(root, image)
            except (CorpusTransferError, BlobError):
                present = target.is_file()
                _download_blob(client, image, target)
                if present:
                    replaced += 1
                else:
                    downloaded += 1
            else:
                kept += 1
    with atomic_file(manifest_path(root, model, manifest.tag)) as handle:
        handle.write(encode_corpus_manifest(manifest.to_dict()))
    return PullReport(model, manifest.tag, kept, downloaded, replaced)


def _refused(response: httpx.Response) -> CorpusTransferError:
    try:
        message = response.json()["error"]
    except (ValueError, KeyError, TypeError):
        message = response.text
    return CorpusTransferError(f"Workbench refused the corpus: {message}")


def push_corpus(
    server_url: str,
    token: str,
    model: str,
    data_root: str | Path,
    *,
    tag: str | None = None,
    transport: httpx.BaseTransport | None = None,
) -> PushReport:
    tag = _clean_tag(tag)
    root = Path(data_root)
    try:
        source = manifest_path(root, model, tag)
    except ValueError as error:
        raise CorpusTransferError(str(error)) from error
    try:
        document = outbound(
            "corpus-manifest", json.loads(source.read_text(encoding="utf-8"))
        )
        manifest = CorpusManifest.decode(document, "manifest")
        manifest_bytes = encode_corpus_manifest(document)
    except FileNotFoundError as error:
        raise CorpusTransferError(
            f"No manifest for {model} (tag {tag!r}) in {root}"
        ) from error
    except (TypeError, ValueError) as error:
        raise CorpusTransferError(str(error)) from error
    _check_scope(manifest, model, tag)
    blobs = [_manifest_blob(root, image) for image in manifest.images]
    with authorized_client(
        server_url, token, timeout=TRANSFER_TIMEOUT, transport=transport
    ) as client:
        if manifest.tag is not None:
            existing = client.get(_model_url(model, manifest.tag))
            if existing.status_code in (200, 422):
                raise CorpusTransferError(f"Tag {manifest.tag} already exists there")
            if existing.status_code != 404:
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
            _model_url(model),
            content=manifest_bytes,
            headers={"Content-Type": "application/json"},
        )
        if response.status_code in (400, 404, 409):
            raise _refused(response)
        response.raise_for_status()
    return PushReport(model, manifest.tag, len(manifest.images))
