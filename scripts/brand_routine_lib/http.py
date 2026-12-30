"""JSON POSTs that carry a bearer token."""

from __future__ import annotations

import http.client
import json
import urllib.parse
from typing import Final

from sync_profiles_lib.models import HttpStatusError

_LOOPBACK: Final = frozenset({"localhost", "127.0.0.1", "::1"})
_TIMEOUT_S: Final = 30.0


def post_json(url: str, payload: object, *, token: str | None = None) -> object:
    """POST `payload` and return the decoded JSON answer, or None if it is empty.

    Follows no redirect, so the token only ever reaches the host in `url`.
    Plain HTTP is refused except to this machine. Raises ValueError for such a
    URL or a non-JSON answer, OSError or HTTPException when the request fails.
    """
    parts = urllib.parse.urlsplit(url)
    connection: http.client.HTTPConnection
    if parts.scheme == "https" and parts.hostname:
        connection = http.client.HTTPSConnection(parts.netloc, timeout=_TIMEOUT_S)
    elif parts.scheme == "http" and parts.hostname in _LOOPBACK:
        connection = http.client.HTTPConnection(parts.netloc, timeout=_TIMEOUT_S)
    else:
        raise ValueError(f"Expected an https:// URL, got {url!r}")

    headers = {
        "Content-Type": "application/json",
        "User-Agent": "kleinbem-brand-routine/1.0",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        connection.request(
            "POST",
            parts.path or "/",
            body=json.dumps(payload).encode(),
            headers=headers,
        )
        response = connection.getresponse()
        text = response.read().decode("utf-8", errors="replace")
    finally:
        connection.close()
    if not 200 <= response.status < 300:
        raise HttpStatusError(response.status, f"{parts.netloc}{parts.path}", text)
    return json.loads(text) if text.strip() else None
