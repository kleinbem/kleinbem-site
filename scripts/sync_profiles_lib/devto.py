"""DEV.to canonical blog syndication."""

from __future__ import annotations

import http.client
import json
import os
from collections.abc import Sequence

from .http import _fetch_json, _https_request, _norm_url
from .models import (
    SITE_URL,
    BlogPostMeta,
    HttpStatusError,
    Platform,
    Status,
    SyncResult,
)
from .report import Report
from .ssot import _normalize_devto_tags


def _canonical_url_is_live(url: str) -> bool:
    """Return True when the canonical blog page is live (HTTP 2xx) on kleinbem.dev."""
    try:
        _https_request("HEAD", url, timeout_s=10.0)
    except HttpStatusError as exc:
        if exc.status == 405:
            try:
                _https_request("GET", url, timeout_s=10.0)
            except (http.client.HTTPException, OSError, ValueError):
                return False
            return True
        return False
    except (http.client.HTTPException, OSError, ValueError):
        return False
    return True


def sync_devto_articles(
    posts: Sequence[BlogPostMeta],
    *,
    expected_username: str,
    apply: bool,
    report: Report,
    draft: bool = False,
) -> SyncResult:
    """Syndicate published kleinbem-site blog posts to DEV.to with canonical_url."""
    api_key = os.environ.get("DEVTO_API_KEY") or None
    if not api_key:
        report.add(
            Platform.DEVTO, Status.SKIPPED, "syndication skipped: DEVTO_API_KEY not set"
        )
        return SyncResult()

    headers = {
        "api-key": api_key,
        "Accept": "application/vnd.forem.api-v1+json",
    }
    try:
        me = _fetch_json("https://dev.to/api/users/me", headers=headers)
    except (http.client.HTTPException, OSError, ValueError) as exc:
        report.add(
            Platform.DEVTO, Status.ERROR, f"cannot verify authenticated user ({exc})"
        )
        return SyncResult(errors=1)
    if not isinstance(me, dict) or me.get("username") != expected_username:
        report.add(
            Platform.DEVTO,
            Status.ERROR,
            f"DEVTO_API_KEY belongs to {me.get('username') if isinstance(me, dict) else None!r}, "
            f"expected {expected_username!r}; refusing to write",
        )
        return SyncResult(errors=1)

    existing_items: list[dict[str, object]] = []
    for page in range(1, 51):
        try:
            page_raw = _fetch_json(
                f"https://dev.to/api/articles/me/all?per_page=100&page={page}",
                headers=headers,
            )
        except (http.client.HTTPException, OSError, ValueError) as exc:
            report.add(
                Platform.DEVTO, Status.ERROR, f"cannot list existing articles ({exc})"
            )
            return SyncResult(errors=1)
        if not isinstance(page_raw, list):
            report.add(
                Platform.DEVTO, Status.ERROR, "unexpected /api/articles/me/all payload"
            )
            return SyncResult(errors=1)
        existing_items.extend(item for item in page_raw if isinstance(item, dict))
        if len(page_raw) < 100:
            break

    by_canonical: dict[str, dict[str, object]] = {}
    for item in existing_items:
        if isinstance(item.get("canonical_url"), str):
            by_canonical[_norm_url(str(item["canonical_url"]))] = item

    errors = 0
    drift = 0
    write_headers = {**headers, "Content-Type": "application/json"}

    for post in posts:
        existing = by_canonical.get(_norm_url(post.canonical_url))
        want_published = not draft
        article_payload = {
            "article": {
                "title": post.title,
                "description": post.description,
                "canonical_url": post.canonical_url,
                "published": want_published,
                "tags": list(post.tags),
                "body_markdown": post.body_markdown,
            }
        }
        if existing is None:
            if not apply:
                report.add(
                    Platform.DEVTO,
                    Status.DRIFT,
                    f"/blog/{post.slug} not yet syndicated",
                )
                drift += 1
                continue
            if want_published and not _canonical_url_is_live(post.canonical_url):
                report.add(
                    Platform.DEVTO,
                    Status.DRIFT,
                    f"skipping /blog/{post.slug} — canonical URL is not live yet ({post.canonical_url})",
                )
                drift += 1
                continue
            try:
                _https_request(
                    "POST",
                    "https://dev.to/api/articles",
                    headers=write_headers,
                    body_bytes=json.dumps(article_payload).encode(),
                )
                report.add(Platform.DEVTO, Status.UPDATED, f"created /blog/{post.slug}")
            except (http.client.HTTPException, OSError, ValueError) as exc:
                report.add(
                    Platform.DEVTO,
                    Status.ERROR,
                    f"cannot create /blog/{post.slug}: {exc}",
                )
                errors += 1
            continue

        existing_body = str(existing.get("body_markdown") or "").strip()
        raw_existing_tags = existing.get("tag_list")
        if isinstance(raw_existing_tags, list):
            norm_existing_tags = _normalize_devto_tags(
                [str(t) for t in raw_existing_tags]
            )
        elif isinstance(raw_existing_tags, str):
            norm_existing_tags = _normalize_devto_tags(
                [t.strip() for t in raw_existing_tags.split(",") if t.strip()]
            )
        else:
            norm_existing_tags = ()
        same = (
            str(existing.get("title") or "") == post.title
            and str(existing.get("description") or "") == post.description
            and bool(existing.get("published")) == want_published
            and frozenset(norm_existing_tags) == frozenset(post.tags)
            and existing_body == post.body_markdown.strip()
        )
        if same:
            report.add(
                Platform.DEVTO, Status.OK, f"/blog/{post.slug} matches canonical post"
            )
            continue
        if not apply:
            report.add(
                Platform.DEVTO,
                Status.DRIFT,
                f"/blog/{post.slug} content/metadata differs on DEV.to",
            )
            drift += 1
            continue
        if (
            want_published
            and not bool(existing.get("published"))
            and not _canonical_url_is_live(post.canonical_url)
        ):
            report.add(
                Platform.DEVTO,
                Status.DRIFT,
                f"skipping /blog/{post.slug} — canonical URL is not live yet ({post.canonical_url})",
            )
            drift += 1
            continue

        article_id = existing.get("id")
        if not isinstance(article_id, int):
            report.add(
                Platform.DEVTO,
                Status.ERROR,
                f"missing integer article id for /blog/{post.slug}",
            )
            errors += 1
            continue
        try:
            _https_request(
                "PUT",
                f"https://dev.to/api/articles/{article_id}",
                headers=write_headers,
                body_bytes=json.dumps(article_payload).encode(),
            )
            report.add(
                Platform.DEVTO, Status.UPDATED, f"/blog/{post.slug} (id={article_id})"
            )
        except (http.client.HTTPException, OSError, ValueError) as exc:
            report.add(
                Platform.DEVTO, Status.ERROR, f"cannot update /blog/{post.slug}: {exc}"
            )
            errors += 1

    active_canonicals = {_norm_url(post.canonical_url) for post in posts}
    site_blog_prefix = f"{_norm_url(f'{SITE_URL}/blog')}/"
    for canonical, item in by_canonical.items():
        if (
            canonical.startswith(site_blog_prefix)
            and canonical not in active_canonicals
            and bool(item.get("published"))
        ):
            report.add(
                Platform.DEVTO,
                Status.DRIFT,
                f"published DEV.to article {canonical} is no longer in published posts (withdraw manually if intended)",
            )
            drift += 1

    return SyncResult(errors=errors, drift=drift)
