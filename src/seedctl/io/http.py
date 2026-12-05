import json

import httpx


def authorized_client(
    server_url: str,
    token: str,
    *,
    timeout: float | httpx.Timeout,
    transport: httpx.BaseTransport | None = None,
) -> httpx.Client:
    return httpx.Client(
        base_url=server_url.rstrip("/") + "/",
        headers={"Authorization": f"Bearer {token}"},
        timeout=timeout,
        transport=transport,
    )


def error_message(response: httpx.Response) -> str:
    # Streaming errors have no .content yet. Stop after the diagnostic prefix.
    limit = 64 * 1024
    try:
        body = response.content[:limit]
    except httpx.ResponseNotRead:
        prefix = bytearray()
        for chunk in response.iter_bytes(chunk_size=8192):
            prefix.extend(chunk[: limit - len(prefix)])
            if len(prefix) == limit:
                break
        body = bytes(prefix)
    text = body.decode(response.encoding or "utf-8", errors="replace")
    try:
        error = json.loads(text)["error"]["message"]
    except (ValueError, TypeError, KeyError):
        return text
    return error if isinstance(error, str) else text


def require_success(response: httpx.Response) -> None:
    try:
        response.raise_for_status()
    except httpx.HTTPStatusError as error:
        detail = error_message(response)
        if not detail:
            raise
        raise httpx.HTTPStatusError(
            f"{error}: {detail}", request=error.request, response=response
        ) from error
