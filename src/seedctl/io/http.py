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
    try:
        error = response.json()["error"]["message"]
    except (ValueError, TypeError, KeyError):
        return response.text
    return error if isinstance(error, str) else response.text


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
