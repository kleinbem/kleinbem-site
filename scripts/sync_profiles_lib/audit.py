"""Read-only audits for GitHub profile READMEs and public web profiles."""

from __future__ import annotations

import http.client
import re
from collections.abc import Callable, Sequence

from .http import _fetch_https_text, _fetch_json
from .models import (
    PROFILE_READMES,
    SITE_URL,
    BlogPostMeta,
    Platform,
    Status,
    SyncResult,
)
from .report import Report


def _readme_links_post(content: str, slug: str) -> bool:
    """Return True when README content links to the exact canonical blog slug."""
    pattern = rf"{re.escape(SITE_URL)}/blog/{re.escape(slug)}(?![A-Za-z0-9_-])"
    return re.search(pattern, content) is not None


def check_profile_readmes(
    posts: Sequence[BlogPostMeta], *, report: Report
) -> SyncResult:
    """Verify published blog posts are cross-linked from personal and org GitHub READMEs."""
    errors = 0
    drift = 0
    for label, raw_url in PROFILE_READMES:
        try:
            content = _fetch_https_text(raw_url, timeout_s=15.0)
        except (http.client.HTTPException, OSError, ValueError) as exc:
            report.add(Platform.README, Status.ERROR, f"cannot fetch {label} ({exc})")
            errors += 1
            continue

        missing_slugs = [
            p.slug for p in posts if not _readme_links_post(content, p.slug)
        ]
        if not missing_slugs:
            report.add(
                Platform.README,
                Status.OK,
                f"{label} links all {len(posts)} published blog post(s)",
            )
        else:
            drift += len(missing_slugs)
            report.add(
                Platform.README,
                Status.DRIFT,
                f"{label} missing blog link(s): {', '.join(missing_slugs)}",
            )

    return SyncResult(errors=errors, drift=drift)


def devto_profile_finding(payload: object) -> tuple[Status, str]:
    """Classify DEV.to's public user JSON: bio and website set, or not."""
    if not isinstance(payload, dict):
        return Status.ERROR, "unexpected public profile payload"
    summary = payload.get("summary")
    website = payload.get("website_url")
    if summary and website and "kleinbem.dev" in str(website):
        return Status.OK, "bio and website_url populated"
    return Status.MANUAL, f"profile bio set: {bool(summary)}, website_url={website!r}"


def discourse_profile_finding(payload: object) -> tuple[Status, str]:
    """Classify NixOS Discourse's public user JSON: profile visible, or hidden."""
    user = payload.get("user") if isinstance(payload, dict) else None
    if not isinstance(user, dict):
        return Status.ERROR, "unexpected public profile payload"
    if user.get("profile_hidden") is True:
        return (
            Status.MANUAL,
            "profile_hidden=True (uncheck in Preferences -> Interface)",
        )
    return Status.OK, "public profile visible"


def check_public_web_profiles(*, report: Report) -> SyncResult:
    """Read-only status check for public JSON profiles without local write tokens."""
    checks: tuple[tuple[Platform, str, Callable[[object], tuple[Status, str]]], ...] = (
        (
            Platform.DEVTO,
            "https://dev.to/api/users/by_username?url=kleinbem",
            devto_profile_finding,
        ),
        (
            Platform.NIXOS_DISCOURSE,
            "https://discourse.nixos.org/u/kleinbem.json",
            discourse_profile_finding,
        ),
    )
    errors = 0
    drift = 0
    for platform, url, classify in checks:
        try:
            status, message = classify(_fetch_json(url))
        except (http.client.HTTPException, OSError, ValueError) as exc:
            status, message = Status.ERROR, f"cannot read public profile ({exc})"
        report.add(platform, status, message)
        if status is Status.ERROR:
            errors += 1
        elif status is Status.MANUAL:
            drift += 1

    return SyncResult(errors=errors, drift=drift)
