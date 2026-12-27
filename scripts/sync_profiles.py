#!/usr/bin/env python3
"""Sync and audit external developer profiles & blog syndication from kleinbem-site SSOT.

Reads `src/lib/data/{site,links}.ts` via Node 22 (`--experimental-strip-types`)
and `src/lib/blog/posts/*.md` directly from the repository:
  - GitHub account metadata (`/user` and `/user/social_accounts` via `gh api`)
  - Public Hugging Face model/dataset/Space README backlinks
  - DEV.to canonical blog syndication (`POST`/`PUT /api/articles` when `DEVTO_API_KEY` is set)
  - GitHub profile README drift check (`kleinbem/README.md`, `kleinbem-dev/.github/profile/README.md`)
  - Read-only public profile checks (`dev.to`, `discourse.nixos.org`)

Usage:
  python3 scripts/sync_profiles.py                        # dry-run drift report
  python3 scripts/sync_profiles.py --apply                # sync GitHub + HF cards
  python3 scripts/sync_profiles.py --apply --syndicate-devto
  python3 scripts/sync_profiles.py --fail-on-drift        # exit 2 when drift exists (for CI alerts)
"""

from __future__ import annotations

import argparse
from collections.abc import Sequence
from pathlib import Path

from sync_profiles_lib.audit import (
    _readme_links_post,
    check_profile_readmes,
    check_public_web_profiles,
)
from sync_profiles_lib.devto import _canonical_url_is_live, sync_devto_articles
from sync_profiles_lib.github_sync import _gh_api, sync_github
from sync_profiles_lib.http import (
    _fetch_https_response,
    _fetch_https_text,
    _fetch_json,
    _https_request,
    _next_link_url,
    _norm_url,
)
from sync_profiles_lib.huggingface import (
    _build_hf_commit_ndjson,
    _fetch_hf_main_sha,
    _resolve_hf_token,
    inject_hf_backlink,
    list_public_hf_repos,
    sync_huggingface_cards,
)
from sync_profiles_lib.models import (
    BLOG_DISTILL,
    BLOG_LAYERSTREAM,
    DEFAULT_DEVTO_TAGS,
    GITHUB_BIO,
    GITHUB_COMPANY,
    GITHUB_HOST,
    HF_DEFAULT_BACKLINK,
    HF_SPECIAL_BACKLINKS,
    PROFILE_READMES,
    SITE_URL,
    BlogPostMeta,
    HfRepoSpec,
    HttpStatusError,
    SsotProfile,
    SyncResult,
)
from sync_profiles_lib.ssot import (
    _is_yaml_bool_true,
    _normalize_devto_tags,
    _strip_unquoted_yaml_comment,
    _unquote_yaml_scalar,
    load_published_posts,
    load_ssot,
    parse_blog_post,
)

__all__ = [
    "BLOG_DISTILL",
    "BLOG_LAYERSTREAM",
    "BlogPostMeta",
    "DEFAULT_DEVTO_TAGS",
    "GITHUB_BIO",
    "GITHUB_COMPANY",
    "GITHUB_HOST",
    "HF_DEFAULT_BACKLINK",
    "HF_SPECIAL_BACKLINKS",
    "HfRepoSpec",
    "HttpStatusError",
    "PROFILE_READMES",
    "SITE_URL",
    "SsotProfile",
    "SyncResult",
    "_build_hf_commit_ndjson",
    "_canonical_url_is_live",
    "_fetch_hf_main_sha",
    "_fetch_https_response",
    "_fetch_https_text",
    "_fetch_json",
    "_gh_api",
    "_https_request",
    "_is_yaml_bool_true",
    "_next_link_url",
    "_norm_url",
    "_normalize_devto_tags",
    "_readme_links_post",
    "_resolve_hf_token",
    "_strip_unquoted_yaml_comment",
    "_unquote_yaml_scalar",
    "check_profile_readmes",
    "check_public_web_profiles",
    "inject_hf_backlink",
    "list_public_hf_repos",
    "load_published_posts",
    "load_ssot",
    "main",
    "parse_args",
    "parse_blog_post",
    "sync_devto_articles",
    "sync_github",
    "sync_huggingface_cards",
]


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Apply changes to API-backed profiles (default is read-only drift report).",
    )
    parser.add_argument(
        "--syndicate-devto",
        action="store_true",
        help="Audit/sync published blog posts to DEV.to when DEVTO_API_KEY is set.",
    )
    parser.add_argument(
        "--devto-draft",
        action="store_true",
        help="Create/update DEV.to articles as drafts instead of published.",
    )
    parser.add_argument(
        "--fail-on-drift",
        action="store_true",
        help="Exit 2 when actionable drift remains after the pass (for CI alert jobs).",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """Entry point. Returns 0 (clean), 1 (error), or 2 (drift with --fail-on-drift)."""
    args = parse_args(argv)
    repo_root = Path(__file__).resolve().parent.parent
    ssot = load_ssot(repo_root)
    posts = load_published_posts(repo_root)

    res = SyncResult()
    res = res.combine(sync_github(ssot, apply=args.apply))
    res = res.combine(sync_huggingface_cards(apply=args.apply))
    res = res.combine(check_profile_readmes(posts))
    if args.syndicate_devto:
        res = res.combine(
            sync_devto_articles(
                posts,
                expected_username=ssot.github_login,
                apply=args.apply,
                draft=args.devto_draft,
            )
        )
    res = res.combine(check_public_web_profiles())

    if res.errors:
        return 1
    if args.fail_on_drift and res.drift:
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
