import hashlib
import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from conftest import annotation_document, manifest_document, manifest_entry

from seedctl.corpus.manifest import (
    MAX_CORPUS_MANIFEST_BYTES,
    BlobError,
    CorpusManifest,
    archive_filename,
    blob_path,
    encode_corpus_manifest,
    load_corpus_manifest,
    manifest_path,
    verified_blob,
)
from seedctl.corpus.transfer import (
    MAX_IMAGE_BYTES,
    CorpusTransferError,
    PullReport,
    PushReport,
    pull_corpus,
    push_corpus,
)

IMAGE_A = b"image a"
IMAGE_B = b"image b"
DIGEST_A = hashlib.sha256(IMAGE_A).hexdigest()
DIGEST_B = hashlib.sha256(IMAGE_B).hexdigest()
CONTRACT_FIXTURE = (
    Path(__file__).parent / "fixtures" / "contracts" / "corpus-manifest.json"
)


def test_shared_corpus_manifest_contract() -> None:
    manifest = CorpusManifest.from_document(
        json.loads(CONTRACT_FIXTURE.read_text(encoding="utf-8"))
    )

    assert manifest.tag == "Spring"
    assert manifest.images[0].annotation is not None


def _manifest() -> dict[str, Any]:
    return manifest_document(
        "seeds",
        [
            manifest_entry(
                DIGEST_A,
                size=len(IMAGE_A),
                split="train",
                annotation=annotation_document(DIGEST_A),
            ),
            manifest_entry(DIGEST_B, size=len(IMAGE_B)),
        ],
    )


def test_manifest_says_which_photographs_are_unclear() -> None:
    document = _manifest()
    document["images"][0]["unclear"] = True

    manifest = CorpusManifest.from_document(document)
    marked, unsaid = manifest.images

    assert marked.unclear is True
    assert unsaid.unclear is False

    encoded = json.loads(encode_corpus_manifest(manifest.to_dict()))
    assert [image["unclear"] for image in encoded["images"]] == [True, False]

    malformed = _manifest()
    malformed["images"][0]["unclear"] = "yes"
    with pytest.raises((ValueError, TypeError), match=r"manifest.images\[0\].unclear"):
        CorpusManifest.from_document(malformed)


def test_manifest_documents_are_valid_and_belong_to_their_image() -> None:
    malformed = _manifest()
    malformed["images"][0]["detection"] = {"schemaVersion": 1}
    with pytest.raises(ValueError, match=r"manifest.images\[0\].detection"):
        CorpusManifest.from_document(malformed)

    mismatched = _manifest()
    mismatched["images"][0]["annotation"]["image"]["height"] += 1
    with pytest.raises(ValueError, match="dimensions differ"):
        CorpusManifest.from_document(mismatched)

    unknown_class = _manifest()
    unknown_class["images"][0]["annotation"]["instances"][0]["class"] = "mould"
    with pytest.raises(ValueError, match="unknown class: mould"):
        CorpusManifest.from_document(unknown_class)

    oversized_image = _manifest()
    oversized_image["images"][0]["bytes"] = MAX_IMAGE_BYTES + 1
    with pytest.raises(
        ValueError, match=r"manifest.images\[0\].bytes.*shared contract"
    ):
        CorpusManifest.from_document(oversized_image)


def test_manifest_encoding_is_canonical_and_bounded() -> None:
    document = _manifest()
    encoded = encode_corpus_manifest(CorpusManifest.from_document(document).to_dict())
    assert json.loads(encoded) == document
    assert encoded.endswith(b"\n")
    assert b": " not in encoded

    document["images"][0]["filename"] = "x" * MAX_CORPUS_MANIFEST_BYTES
    with pytest.raises(ValueError, match=f"exceeds {MAX_CORPUS_MANIFEST_BYTES} bytes"):
        encode_corpus_manifest(CorpusManifest.from_document(document).to_dict())


def _server(
    *,
    blobs: dict[str, bytes] | None = None,
    manifest: dict[str, Any] | None = None,
):
    served = {DIGEST_A: IMAGE_A, DIGEST_B: IMAGE_B} if blobs is None else blobs
    document = _manifest() if manifest is None else manifest
    requests: list[str] = []

    def handle(request: httpx.Request) -> httpx.Response:
        requests.append(request.url.path)
        assert request.headers["Authorization"] == "Bearer secret"
        if request.url.path == f"/api/transfer/models/{document['model']['id']}":
            return httpx.Response(200, json=document)
        digest = request.url.path.removeprefix("/api/images/")
        if digest in served:
            return httpx.Response(200, content=served[digest])
        return httpx.Response(404)

    return handle, requests


def _pull(root: Path, handle) -> PullReport:
    return pull_corpus(
        "https://workbench.example",
        "secret",
        "seeds",
        root,
        transport=httpx.MockTransport(handle),
    )


def test_pull_materializes_blobs_and_the_manifest(tmp_path: Path) -> None:
    handle, requests = _server()
    root = tmp_path / "data"

    report = _pull(root, handle)

    assert report == PullReport("seeds", None, kept=0, downloaded=2, replaced=0)
    assert report.images == 2
    assert blob_path(root, DIGEST_A).read_bytes() == IMAGE_A
    assert blob_path(root, DIGEST_B).read_bytes() == IMAGE_B
    manifest = root / "corpora" / "seeds" / "corpus.json"
    assert json.loads(manifest.read_text(encoding="utf-8")) == _manifest()
    assert requests == [
        "/api/transfer/models/seeds",
        f"/api/images/{DIGEST_A}",
        f"/api/images/{DIGEST_B}",
    ]
    assert sorted(child.name for child in root.iterdir()) == ["blobs", "corpora"]
    annotated = load_corpus_manifest(manifest).annotated
    assert [image.digest for image in annotated] == [DIGEST_A]
    assert annotated[0].split == "train"
    assert verified_blob(root, DIGEST_A) == blob_path(root, DIGEST_A)


def test_pull_keeps_blobs_that_verify(tmp_path: Path) -> None:
    present = blob_path(tmp_path, DIGEST_A)
    present.parent.mkdir(parents=True)
    present.write_bytes(IMAGE_A)
    handle, requests = _server(blobs={DIGEST_B: IMAGE_B})

    assert _pull(tmp_path, handle) == PullReport("seeds", None, 1, 1, 0)

    assert requests == [
        "/api/transfer/models/seeds",
        f"/api/images/{DIGEST_B}",
    ]
    assert blob_path(tmp_path, DIGEST_B).read_bytes() == IMAGE_B


def test_pull_replaces_a_cached_blob_that_fails_verification(tmp_path: Path) -> None:
    corrupted = blob_path(tmp_path, DIGEST_A)
    corrupted.parent.mkdir(parents=True)
    corrupted.write_bytes(b"bit rot")
    handle, requests = _server()

    assert _pull(tmp_path, handle) == PullReport("seeds", None, 0, 1, 1)

    assert requests == [
        "/api/transfer/models/seeds",
        f"/api/images/{DIGEST_A}",
        f"/api/images/{DIGEST_B}",
    ]
    assert corrupted.read_bytes() == IMAGE_A
    assert [child.name for child in corrupted.parent.iterdir()] == [DIGEST_A]


def test_verified_blob_rejects_mismatched_bytes(tmp_path: Path) -> None:
    target = blob_path(tmp_path, DIGEST_A)
    target.parent.mkdir(parents=True)
    target.write_bytes(IMAGE_B)

    with pytest.raises(BlobError, match="digest verification"):
        verified_blob(tmp_path, DIGEST_A)
    with pytest.raises(BlobError, match="missing"):
        verified_blob(tmp_path, DIGEST_B)

    target.write_bytes(IMAGE_A)
    assert verified_blob(tmp_path, DIGEST_A) == target


def test_pull_rejects_corrupted_images(tmp_path: Path) -> None:
    handle, _ = _server(blobs={DIGEST_A: IMAGE_A, DIGEST_B: b"tampered"})
    with pytest.raises(ValueError, match="digest verification"):
        _pull(tmp_path, handle)

    assert blob_path(tmp_path, DIGEST_A).read_bytes() == IMAGE_A
    assert not blob_path(tmp_path, DIGEST_B).exists()
    assert not blob_path(tmp_path, DIGEST_B).parent.exists()
    assert not (tmp_path / "corpora").exists()


def test_pull_rejects_a_blob_size_that_differs_from_the_manifest(
    tmp_path: Path,
) -> None:
    manifest = _manifest()
    manifest["images"][0]["bytes"] = len(IMAGE_A) + 1
    handle, _ = _server(manifest=manifest)

    with pytest.raises(CorpusTransferError, match="size differs"):
        _pull(tmp_path, handle)

    assert not blob_path(tmp_path, DIGEST_A).exists()
    assert not (tmp_path / "corpora").exists()


def test_pull_rejects_invalid_manifest_entries(tmp_path: Path) -> None:
    manifest = _manifest()
    manifest["images"][1]["digest"] = "not-a-digest"
    handle, requests = _server(manifest=manifest)
    with pytest.raises(
        CorpusTransferError, match=r"manifest.images\[1\].digest.*shared contract"
    ):
        _pull(tmp_path, handle)
    assert requests == ["/api/transfer/models/seeds"]
    assert list(tmp_path.iterdir()) == []


def test_pull_propagates_http_errors(tmp_path: Path) -> None:
    handle, _ = _server(blobs={})
    with pytest.raises(httpx.HTTPStatusError):
        _pull(tmp_path, handle)
    assert not blob_path(tmp_path, DIGEST_A).exists()
    assert not (tmp_path / "corpora").exists()


def test_pull_rejects_unknown_schema_versions(tmp_path: Path) -> None:
    manifest = _manifest()
    manifest["schemaVersion"] = 99
    handle, requests = _server(manifest=manifest)
    with pytest.raises(
        CorpusTransferError, match="manifest.schemaVersion.*shared contract"
    ):
        _pull(tmp_path, handle)
    assert requests == ["/api/transfer/models/seeds"]
    assert list(tmp_path.iterdir()) == []


def test_failed_pull_leaves_the_previous_manifest_untouched(tmp_path: Path) -> None:
    manifest = tmp_path / "corpora" / "seeds" / "corpus.json"
    manifest.parent.mkdir(parents=True)
    manifest.write_text("previous", encoding="utf-8")
    handle, _ = _server(blobs={DIGEST_A: IMAGE_A, DIGEST_B: b"tampered"})

    with pytest.raises(ValueError, match="digest verification"):
        _pull(tmp_path, handle)

    assert manifest.read_text(encoding="utf-8") == "previous"
    assert [child.name for child in manifest.parent.iterdir()] == ["corpus.json"]


def test_pull_replaces_the_previous_manifest(tmp_path: Path) -> None:
    manifest = tmp_path / "corpora" / "seeds" / "corpus.json"
    manifest.parent.mkdir(parents=True)
    manifest.write_text("previous", encoding="utf-8")
    handle, _ = _server()

    _pull(tmp_path, handle)

    assert json.loads(manifest.read_text(encoding="utf-8")) == _manifest()
    assert [child.name for child in manifest.parent.iterdir()] == ["corpus.json"]


def _data_root(root: Path, document: dict[str, Any] | None = None) -> None:
    for digest, image in ((DIGEST_A, IMAGE_A), (DIGEST_B, IMAGE_B)):
        path = blob_path(root, digest)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(image)
    document = _manifest() if document is None else document
    manifest = manifest_path(root, document["model"]["id"], document["tag"])
    manifest.parent.mkdir(parents=True, exist_ok=True)
    manifest.write_text(json.dumps(document), encoding="utf-8")


def _receiver(*, model: str = "seeds"):
    received: list[tuple[str, str, bytes]] = []

    def handle(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "Bearer secret"
        received.append((request.method, request.url.path, request.content))
        if request.url.path == f"/api/transfer/models/{model}":
            if request.method == "GET":
                return httpx.Response(404)
            return httpx.Response(201, json={"modelId": model, "tagId": None})
        assert request.method == "PUT"
        assert request.headers["Content-Type"] == "image/avif"
        digest = request.url.path.removeprefix("/api/images/")
        assert hashlib.sha256(request.content).hexdigest() == digest
        return httpx.Response(200, json={"digest": digest})

    return handle, received


def _push(root: Path, handle, tag: str | None = None) -> PushReport:
    return push_corpus(
        "https://workbench.example",
        "secret",
        "seeds",
        root,
        tag=tag,
        transport=httpx.MockTransport(handle),
    )


def test_paths_and_download_names_match_the_web_zip_layout(tmp_path: Path) -> None:
    fixture = Path(__file__).parent / "fixtures/corpus-layout.json"
    for item in json.loads(fixture.read_text(encoding="utf-8")):
        assert archive_filename(item["model"], item["tag"]) == item["filename"]
        assert (
            manifest_path(tmp_path, item["model"], item["tag"])
            == tmp_path / item["path"]
        )


def test_model_and_tag_scopes_roundtrip_independently(tmp_path: Path) -> None:
    source = {}
    destination = {}
    args = ("https://workbench.example", "secret")
    for model in ("seeds", "flowers"):
        for tag in (None, "Spring", model, "春" * 40, "a & b/"):
            source[model, tag] = manifest_document(model, [], tag=tag)

    def handle(request: httpx.Request, store: dict) -> httpx.Response:
        model = request.url.path.removeprefix("/api/transfer/models/")
        tag = request.url.params.get("tagName")
        if request.method == "GET":
            for (owner, name), document in store.items():
                if model == owner and (
                    name == tag or (name and tag and name.casefold() == tag.casefold())
                ):
                    return httpx.Response(200, json=document)
            return httpx.Response(404)
        assert request.method == "PUT" and not request.url.query
        document = json.loads(request.content)
        assert document["model"]["id"] == model
        key = model, document["tag"]
        if document["tag"] is not None and key in store:
            return httpx.Response(409, json={"error": "Tag already exists"})
        store[key] = document
        return httpx.Response(201, json={"modelId": model, "tagId": document["tag"]})

    for (model, tag), document in source.items():
        report = pull_corpus(
            *args,
            model,
            tmp_path,
            tag=tag.lower() if tag else None,
            transport=httpx.MockTransport(lambda req: handle(req, source)),
        )
        assert (report.model, report.tag) == (model, tag)
        path = manifest_path(tmp_path, model, tag)
        assert json.loads(path.read_text(encoding="utf-8")) == document
        assert push_corpus(
            *args,
            model,
            tmp_path,
            tag=tag.lower() if tag else None,
            transport=httpx.MockTransport(lambda req: handle(req, destination)),
        ) == PushReport(model, tag, 0)
    assert destination == source


@pytest.mark.parametrize(
    "model,tag", [("other", None), ("seeds", "seeds"), ("seeds", "Spring")]
)
def test_transfer_rejects_a_mismatched_manifest_scope(tmp_path: Path, model, tag):
    document = manifest_document(model, [], tag=tag)
    with pytest.raises(CorpusTransferError, match="another"):
        _pull(tmp_path, lambda _: httpx.Response(200, json=document))
    path = manifest_path(tmp_path, "seeds")
    assert not path.exists()
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(document), encoding="utf-8")
    handle, requests = _receiver()
    with pytest.raises(CorpusTransferError, match="another"):
        _push(tmp_path, handle)
    assert requests == []


def test_push_sends_every_blob_and_then_the_manifest(tmp_path: Path) -> None:
    _data_root(tmp_path)
    handle, received = _receiver()

    assert _push(tmp_path, handle) == PushReport("seeds", None, 2)

    assert [(method, path) for method, path, _ in received] == [
        ("PUT", f"/api/images/{DIGEST_A}"),
        ("PUT", f"/api/images/{DIGEST_B}"),
        ("PUT", "/api/transfer/models/seeds"),
    ]
    assert received[0][2] == IMAGE_A
    assert json.loads(received[-1][2]) == _manifest()


@pytest.mark.parametrize("status", [200, 422])
def test_push_refuses_before_sending_when_the_tag_exists(
    tmp_path: Path, status: int
) -> None:
    _data_root(tmp_path, {**_manifest(), "tag": "Spring"})
    received: list[str] = []

    def handle(request: httpx.Request) -> httpx.Response:
        received.append(request.method)
        if request.method == "GET":
            return httpx.Response(status, json={"error": "too large"})
        raise AssertionError(f"unexpected {request.method}")

    with pytest.raises(CorpusTransferError, match="already exists"):
        _push(tmp_path, handle, tag="Spring")

    assert received == ["GET"]


@pytest.mark.parametrize("status", [400, 404, 409])
def test_push_reports_a_refused_manifest(tmp_path: Path, status: int) -> None:
    _data_root(tmp_path)

    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/transfer/models/seeds":
            return httpx.Response(status, json={"error": "Unknown model: seeds"})
        return httpx.Response(200, json={"digest": "ok"})

    with pytest.raises(CorpusTransferError, match="Unknown model: seeds"):
        _push(tmp_path, handle)


def test_transfer_normalizes_and_validates_tag_names(tmp_path: Path) -> None:
    document = manifest_document("seeds", [], tag="Spring")
    seen_queries: list[str | None] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen_queries.append(request.url.params.get("tagName"))
        return httpx.Response(200, json=document)

    report = pull_corpus(
        "https://workbench.example",
        "secret",
        "seeds",
        tmp_path,
        tag="  Spring  ",
        transport=httpx.MockTransport(handle),
    )
    assert report == PullReport("seeds", "Spring", 0, 0, 0)
    assert seen_queries == ["Spring"]
    assert manifest_path(tmp_path, "seeds", "  Spring  ").is_file()

    def unexpected(_: httpx.Request) -> httpx.Response:
        raise AssertionError("should not request")

    for invalid in ("", "   ", "a" * 81):
        with pytest.raises(ValueError, match="Invalid tag name"):
            manifest_path(tmp_path, "seeds", invalid)
        with pytest.raises(CorpusTransferError, match="Invalid tag name"):
            pull_corpus(
                "https://workbench.example",
                "secret",
                "seeds",
                tmp_path,
                tag=invalid,
                transport=httpx.MockTransport(unexpected),
            )


def test_push_verifies_blobs_before_sending_anything(tmp_path: Path) -> None:
    _data_root(tmp_path)
    blob_path(tmp_path, DIGEST_B).write_bytes(b"bit rot")
    handle, received = _receiver()

    with pytest.raises(BlobError, match="digest verification"):
        _push(tmp_path, handle)

    assert received == []


def test_push_verifies_manifest_blob_sizes_before_sending_anything(
    tmp_path: Path,
) -> None:
    document = _manifest()
    document["images"][0]["bytes"] = len(IMAGE_A) + 1
    _data_root(tmp_path, document)
    handle, received = _receiver()

    with pytest.raises(CorpusTransferError, match="size differs"):
        _push(tmp_path, handle)

    assert received == []


def test_push_requires_a_local_manifest(tmp_path: Path) -> None:
    handle, received = _receiver()

    with pytest.raises(CorpusTransferError, match="No manifest"):
        _push(tmp_path, handle)

    assert received == []


@pytest.mark.parametrize("declared", [False, True])
def test_pull_bounds_streamed_blobs_and_preserves_cached_bytes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, declared: bool
) -> None:
    from seedctl.corpus import transfer

    monkeypatch.setattr(transfer, "MAX_IMAGE_BYTES", 4)
    cached = blob_path(tmp_path, DIGEST_A)
    cached.parent.mkdir(parents=True)
    cached.write_bytes(b"old")

    class Stream(httpx.SyncByteStream):
        def __iter__(self):
            yield b"abc"
            yield b"def"

    def server(request: httpx.Request) -> httpx.Response:
        if "/models/" in request.url.path:
            return httpx.Response(200, json=_manifest())
        return httpx.Response(
            200, headers={"content-length": "6"} if declared else {}, stream=Stream()
        )

    with pytest.raises(CorpusTransferError, match="Image exceeds 4 bytes"):
        _pull(tmp_path, server)
    assert cached.read_bytes() == b"old"
    assert list(cached.parent.iterdir()) == [cached]
    assert not (tmp_path / "corpora").exists()


def test_push_validates_the_document_before_any_request(tmp_path):
    document = _manifest()
    document["schemaVersion"] = 99
    _data_root(tmp_path, document)
    handle, received = _receiver()
    with pytest.raises(CorpusTransferError, match="schemaVersion"):
        _push(tmp_path, handle)
    assert received == []


def test_manifest_requires_an_explicit_unclear_flag():
    document = _manifest()
    document["images"][0].pop("unclear")
    with pytest.raises(ValueError, match="unclear"):
        CorpusManifest.from_document(document)


def test_manifest_frames_images_to_the_dish_only_for_a_dish_model() -> None:
    document = _manifest()
    coverage = {
        "kind": "dish",
        "circle": {"x": 50.0, "y": 40.0, "radius": 30.0},
        "margin": 0.15,
    }
    document["model"]["area"] = "dish"
    document["images"][0]["coverage"] = coverage

    manifest = CorpusManifest.from_document(document)
    assert manifest.area == "dish"
    assert manifest.images[0].coverage is not None
    assert manifest.images[0].coverage.to_dict() == coverage
    assert manifest.images[1].coverage is None
    assert manifest.annotated[0].coverage == manifest.images[0].coverage
    assert manifest.to_dict() == document

    document["model"]["area"] = "image"
    with pytest.raises(
        ValueError, match="frames an image to a dish under an image area"
    ):
        CorpusManifest.from_document(document)
    document["model"]["area"] = "plate"
    with pytest.raises(ValueError, match=r"manifest.model.area"):
        CorpusManifest.from_document(document)


@pytest.mark.parametrize(
    ("status", "body", "message"),
    [
        (401, b'{"error":{"message":"Models key required"}}', "Models key required"),
        (404, b"Corpus unavailable", "Corpus unavailable"),
        (404, b"", ""),
    ],
)
def test_pull_reports_streaming_http_error(tmp_path, status, body, message):
    def handle(request):
        return httpx.Response(status, stream=httpx.ByteStream(body))

    with pytest.raises(httpx.HTTPStatusError) as error:
        _pull(tmp_path, handle)
    assert str(status) in str(error.value)
    assert message in str(error.value)


def test_manifest_tag_limit_counts_unicode_code_points():
    tag = "𠮷🌱" * 40
    document = manifest_document("seeds", [], tag=tag)
    assert CorpusManifest.from_document(document).tag == tag
    with pytest.raises(ValueError):
        CorpusManifest.from_document({**document, "tag": tag + "春"})
