"""Read-only audits for GitHub profile READMEs and public web profiles."""

from __future__ import annotations

import http.client
import re
from collections.abc import Sequence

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


def check_public_web_profiles(*, report: Report) -> SyncResult:
    """Read-only status check for public JSON profiles without local write tokens."""
    errors = 0
    drift = 0
    try:
        devto = _fetch_json("https://dev.to/api/users/by_username?url=kleinbem")
        if isinstance(devto, dict):
            summary = devto.get("summary")
            website = devto.get("website_url")
            if summary and website and "kleinbem.dev" in str(website):
                report.add(Platform.DEVTO, Status.OK, "bio and website_url populated")
            else:
                drift += 1
                report.add(
                    Platform.DEVTO,
                    Status.MANUAL,
                    f"profile bio set: {bool(summary)}, website_url={website!r}",
                )
    except (http.client.HTTPException, OSError, ValueError) as exc:
        report.add(Platform.DEVTO, Status.ERROR, f"cannot read public profile ({exc})")
        errors += 1

    try:
        disc = _fetch_json("https://discourse.nixos.org/u/kleinbem.json")
        if isinstance(disc, dict) and isinstance(disc.get("user"), dict):
            user = disc["user"]
            if user.get("profile_hidden") is True:
                drift += 1
                report.add(
                    Platform.NIXOS_DISCOURSE,
                    Status.MANUAL,
                    "profile_hidden=True (uncheck in Preferences -> Interface)",
                )
            else:
                report.add(
                    Platform.NIXOS_DISCOURSE, Status.OK, "public profile visible"
                )
    except (http.client.HTTPException, OSError, ValueError) as exc:
        report.add(
            Platform.NIXOS_DISCOURSE,
            Status.ERROR,
            f"cannot read public profile ({exc})",
        )
        errors += 1

    return SyncResult(errors=errors, drift=drift)
