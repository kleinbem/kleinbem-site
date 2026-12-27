"""Hardened HTTPS client and URL helpers for profile sync."""

from __future__ import annotations

import http.client
import json
import re
import urllib.parse
from collections.abc import Mapping

from .models import HttpStatusError


def _https_request(
    method: str,
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    body_bytes: bytes | None = None,
    timeout_s: float = 15.0,
    max_redirects: int = 3,
) -> tuple[str, str | None]:
    """Perform an HTTPS request, following redirects safely on GET/HEAD only."""
    current = url
    req_headers = {"User-Agent": "kleinbem-profile-sync/1.1"}
    if headers:
        req_headers.update(headers)

    for _ in range(max_redirects + 1):
        parts = urllib.parse.urlsplit(current)
        if parts.scheme != "https" or not parts.netloc:
            raise ValueError(f"Expected https:// URL with host, got {current!r}")
        path = parts.path or "/"
        if parts.query:
            path = f"{path}?{parts.query}"

        conn = http.client.HTTPSConnection(parts.netloc, timeout=timeout_s)
        try:
            conn.request(method, path, body=body_bytes, headers=req_headers)
            resp = conn.getresponse()
            status = resp.status
            location = resp.getheader("Location")
            link_hdr = resp.getheader("Link")
            raw_body = resp.read()
        finally:
            conn.close()

        if (
            method in ("GET", "HEAD")
            and status in (301, 302, 303, 307, 308)
            and location
        ):
            next_url = urllib.parse.urljoin(current, location)
            if urllib.parse.urlsplit(next_url).netloc.lower() != parts.netloc.lower():
                req_headers = {
                    k: v
                    for k, v in req_headers.items()
                    if k.lower() not in {"authorization", "api-key", "cookie"}
                }
            current = next_url
            continue
        decoded = raw_body.decode("utf-8", errors="replace")
        if not (200 <= status < 300):
            raise HttpStatusError(status, current, decoded)
        return decoded, link_hdr

    raise OSError(f"Too many redirects fetching {url}")


def _fetch_https_response(
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    timeout_s: float = 15.0,
    max_redirects: int = 3,
) -> tuple[str, str | None]:
    return _https_request(
        "GET",
        url,
        headers=headers,
        timeout_s=timeout_s,
        max_redirects=max_redirects,
    )


def _fetch_https_text(
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    timeout_s: float = 15.0,
    max_redirects: int = 3,
) -> str:
    text, _ = _fetch_https_response(
        url, headers=headers, timeout_s=timeout_s, max_redirects=max_redirects
    )
    return text


def _fetch_json(
    url: str, *, headers: Mapping[str, str] | None = None, timeout_s: float = 15.0
) -> object:
    return json.loads(_fetch_https_text(url, headers=headers, timeout_s=timeout_s))


def _next_link_url(link_header: str | None) -> str | None:
    """Extract RFC 5988 rel='next' URL from an HTTP Link header, if present."""
    if not link_header:
        return None
    match = re.search(r'<([^>]+)>\s*;\s*rel="next"', link_header)
    return match.group(1) if match else None


def _norm_url(url: str) -> str:
    norm = url.strip().rstrip("/").lower()
    return norm.replace("://twitter.com/", "://x.com/")
