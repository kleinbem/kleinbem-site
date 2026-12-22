#!/usr/bin/env python3
"""Sync and audit external developer profiles & blog syndication from kleinbem-site SSOT.

Reads `src/lib/data/{site,links}.ts` via Node 22 (`--experimental-strip-types`)
and `src/lib/blog/posts/*.md` directly from the repository:
  - GitHub account metadata (`/user` and `/user/social_accounts` via `gh api`)
  - Public Hugging Face model/dataset/Space README backlinks (via `hf` CLI)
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
import base64
import http.client
import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

SITE_URL: Final[str] = "https://www.kleinbem.dev"
BLOG_LAYERSTREAM: Final[str] = f"{SITE_URL}/blog/layerstream-orin-nano-benchmarks"
BLOG_DISTILL: Final[str] = f"{SITE_URL}/blog/mesh-distill-plugin-orin-nano"
GITHUB_HOST: Final[str] = "github.com"
GITHUB_COMPANY: Final[str] = "@kleinbem-dev"
GITHUB_BIO: Final[str] = (
    "Systems & AI infrastructure engineer: open-weight LLM inference & "
    "post-training on constrained/idle GPUs, Linux platforms. "
    "Mesh-LLM & Nixpkgs maintainer."
)

PROFILE_READMES: Final[tuple[tuple[str, str], ...]] = (
    (
        "kleinbem/README.md",
        "https://raw.githubusercontent.com/kleinbem/kleinbem/main/README.md",
    ),
    (
        "kleinbem-dev/.github/profile/README.md",
        "https://raw.githubusercontent.com/kleinbem-dev/.github/main/profile/README.md",
    ),
)

# Dedicated blog deep-dive backlinks by Hugging Face repo slug; all other
# kleinbem HF repos receive the canonical author + blog link line.
HF_SPECIAL_BACKLINKS: Final[dict[str, str]] = {
    "kleinbem/Qwen3-4B-MoA-Distill-GGUF": (
        f"- **Engineering Deep Dive**: [Distilling a 35B MoE Mesh Into a 2.53 GiB "
        f"4B Model on an 8 GB Jetson Orin Nano]({BLOG_DISTILL}) · [kleinbem.dev]({SITE_URL})"
    ),
    "kleinbem/mesh-moa-distill-v0": (
        f"- **Engineering Deep Dive**: [Distilling a 35B MoE Mesh Into a 2.53 GiB "
        f"4B Model on an 8 GB Jetson Orin Nano]({BLOG_DISTILL}) · [kleinbem.dev]({SITE_URL})"
    ),
    "kleinbem/layerstream-orin-nano-benchmarks": (
        f"- **Engineering Deep Dive**: [Running 32B Dense and 30B MoE Models on an "
        f"8 GB Jetson Orin Nano]({BLOG_LAYERSTREAM}) · [kleinbem.dev]({SITE_URL})"
    ),
    "kleinbem/layerstream-benchmarks": (
        f"- **Engineering Deep Dive**: [Running 32B Dense and 30B MoE Models on an "
        f"8 GB Jetson Orin Nano]({BLOG_LAYERSTREAM}) · "
        f"**Author**: [Martin Kleinberger (`kleinbem.dev`)]({SITE_URL})"
    ),
}
HF_DEFAULT_BACKLINK: Final[str] = (
    f"- **Author & Engineering Blog**: [Martin Kleinberger (`kleinbem.dev`)]({SITE_URL}) "
    f"· [kleinbem.dev/blog]({SITE_URL}/blog)"
)
DEFAULT_DEVTO_TAGS: Final[tuple[str, ...]] = ("ai", "llm", "rust", "linux")


@dataclass(frozen=True, slots=True)
class SsotProfile:
    """Canonical profile metadata loaded from src/lib/data/{site,links}.ts."""

    name: str
    github_login: str
    site_url: str
    twitter_username: str
    github_company: str
    github_bio: str
    desired_github_socials: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class HfRepoSpec:
    """A public Hugging Face repository owned by kleinbem."""

    repo_type: str
    api_plural: str
    repo_id: str


@dataclass(frozen=True, slots=True)
class BlogPostMeta:
    """Published blog post loaded from src/lib/blog/posts/*.md."""

    slug: str
    title: str
    description: str
    canonical_url: str
    tags: tuple[str, ...]
    body_markdown: str


@dataclass(frozen=True, slots=True)
class SyncResult:
    """Outcome counters for a sync/audit pass."""

    errors: int = 0
    drift: int = 0

    def combine(self, other: SyncResult) -> SyncResult:
        return SyncResult(
            errors=self.errors + other.errors,
            drift=self.drift + other.drift,
        )


class HttpStatusError(OSError):
    """HTTP response outside 2xx with status code preserved."""

    def __init__(self, status: int, url: str, body: str = "") -> None:
        detail = f": {body[:200]}" if body else ""
        super().__init__(f"HTTP {status} for {url}{detail}")
        self.status = status
        self.url = url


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


def load_ssot(repo_root: Path) -> SsotProfile:
    """Load canonical profile values from TypeScript SSOT modules via Node 22."""
    data_dir = (repo_root / "src" / "lib" / "data").resolve()
    site_uri_js = json.dumps((data_dir / "site.ts").as_uri())
    links_uri_js = json.dumps((data_dir / "links.ts").as_uri())
    node_code = (
        f"import {{ site }} from {site_uri_js};"
        f"import {{ links }} from {links_uri_js};"
        "console.log(JSON.stringify({ site, links }));"
    )
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", node_code],
        check=True,
        capture_output=True,
        text=True,
    )
    parsed = json.loads(proc.stdout)
    if not isinstance(parsed, dict):
        raise TypeError("Expected JSON object from SSOT loader")

    site_raw = parsed.get("site")
    links_raw = parsed.get("links")
    if not isinstance(site_raw, dict) or not isinstance(links_raw, list):
        raise TypeError("Malformed site or links export in SSOT")

    name = str(site_raw.get("name", "Martin Kleinberger"))
    link_by_label: dict[str, str] = {}
    for item in links_raw:
        if (
            isinstance(item, dict)
            and isinstance(item.get("label"), str)
            and isinstance(item.get("url"), str)
        ):
            link_by_label[item["label"]] = item["url"]

    gh_url = link_by_label.get("GitHub", "https://github.com/kleinbem")
    github_login = gh_url.rstrip("/").rsplit("/", maxsplit=1)[-1]
    if not github_login:
        raise ValueError(f"Cannot parse GitHub login from {gh_url!r}")

    x_url = link_by_label.get("X / Twitter", "https://x.com/kleinbem")
    twitter_username = x_url.rstrip("/").rsplit("/", maxsplit=1)[-1].removeprefix("@")

    # GitHub caps /user/social_accounts at 4 total entries, and twitter_username
    # is backed by the X/Twitter entry in those 4 slots.
    desired_socials: list[str] = []
    for label in ("LinkedIn", "Hugging Face", "YouTube", "X / Twitter"):
        url = link_by_label.get(label)
        if url:
            desired_socials.append(url)

    return SsotProfile(
        name=name,
        github_login=github_login,
        site_url=SITE_URL,
        twitter_username=twitter_username,
        github_company=GITHUB_COMPANY,
        github_bio=GITHUB_BIO,
        desired_github_socials=tuple(desired_socials),
    )


def _strip_unquoted_yaml_comment(value: str) -> str:
    """Strip an unquoted YAML inline comment (`# ...` preceded by whitespace)."""
    stripped = value.strip()
    if not stripped:
        return ""
    if stripped[0] in ('"', "'"):
        quote = stripped[0]
        idx = 1
        escaped = False
        while idx < len(stripped):
            ch = stripped[idx]
            if quote == '"':
                if ch == "\\" and not escaped:
                    escaped = True
                    idx += 1
                    continue
                if ch == '"' and not escaped:
                    return stripped[: idx + 1]
                escaped = False
            elif ch == "'":
                if idx + 1 < len(stripped) and stripped[idx + 1] == "'":
                    idx += 2
                    continue
                return stripped[: idx + 1]
            idx += 1
        return stripped
    comment_match = re.search(r"(?:^|\s)#.*$", stripped)
    if comment_match:
        return stripped[: comment_match.start()].strip()
    return stripped


def _unquote_yaml_scalar(value: str) -> str:
    stripped = _strip_unquoted_yaml_comment(value)
    if len(stripped) >= 2 and stripped[0] == stripped[-1] and stripped[0] in ('"', "'"):
        if stripped[0] == '"':
            try:
                decoded = json.loads(stripped)
                if isinstance(decoded, str):
                    return decoded
            except json.JSONDecodeError:
                pass
        if stripped[0] == "'":
            return stripped[1:-1].replace("''", "'")
        return stripped[1:-1]
    return stripped


def _is_yaml_bool_true(raw_value: str) -> bool:
    """Match gray-matter/js-yaml boolean `true` semantics (unquoted only)."""
    cleaned = _strip_unquoted_yaml_comment(raw_value)
    return cleaned in {"true", "True", "TRUE"}


def _normalize_devto_tags(raw_tags: Sequence[str]) -> tuple[str, ...]:
    """Normalize tags to DEV.to constraints (max 4 lowercase alphanumeric strings)."""
    cleaned: list[str] = []
    for tag in raw_tags:
        norm = re.sub(r"[^a-z0-9]", "", tag.lower())
        if norm and norm not in cleaned:
            cleaned.append(norm[:30])
        if len(cleaned) == 4:
            break
    return tuple(cleaned) if cleaned else DEFAULT_DEVTO_TAGS


def parse_blog_post(path: Path) -> BlogPostMeta | None:
    """Parse a Markdown blog post's frontmatter; returns None for drafts."""
    raw = path.read_text(encoding="utf-8")
    fm_match = re.match(r"\A---\r?\n(.*?)\r?\n---\r?\n(.*)\Z", raw, flags=re.DOTALL)
    if not fm_match:
        return None
    fm_block, body = fm_match.group(1), fm_match.group(2).strip()
    meta: dict[str, str] = {}
    raw_meta: dict[str, str] = {}
    tags: list[str] = []
    in_tags_list = False
    for line in fm_block.splitlines():
        if in_tags_list:
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            item_match = re.match(r"^\s*-\s+(.+)$", line)
            if item_match:
                tags.append(_unquote_yaml_scalar(item_match.group(1)))
                continue
            in_tags_list = False
        kv = re.match(r"^([A-Za-z0-9_-]+):\s*(.*)$", line)
        if not kv:
            continue
        key, val = kv.group(1), kv.group(2).strip()
        if key == "tags":
            clean_val = _strip_unquoted_yaml_comment(val)
            if clean_val.startswith("[") and clean_val.endswith("]"):
                tags.extend(
                    _unquote_yaml_scalar(part)
                    for part in clean_val[1:-1].split(",")
                    if part.strip()
                )
            elif not clean_val:
                in_tags_list = True
        else:
            raw_meta[key] = val
            meta[key] = _unquote_yaml_scalar(val)

    if _is_yaml_bool_true(raw_meta.get("draft", "")):
        return None
    title = meta.get("title")
    description = meta.get("description", "")
    if not title:
        return None

    slug = path.stem
    canonical_url = f"{SITE_URL}/blog/{slug}"
    attribution = f"*Originally published at [{canonical_url.removeprefix('https://www.')}]({canonical_url}).*\n\n"
    return BlogPostMeta(
        slug=slug,
        title=title,
        description=description,
        canonical_url=canonical_url,
        tags=_normalize_devto_tags(tags),
        body_markdown=f"{attribution}{body}\n",
    )


def load_published_posts(repo_root: Path) -> list[BlogPostMeta]:
    """Load all non-draft posts from src/lib/blog/posts/*.md."""
    posts_dir = repo_root / "src" / "lib" / "blog" / "posts"
    if not posts_dir.is_dir():
        return []
    posts: list[BlogPostMeta] = []
    for md_path in sorted(posts_dir.glob("*.md")):
        parsed = parse_blog_post(md_path)
        if parsed is not None:
            posts.append(parsed)
    return posts


def _norm_url(url: str) -> str:
    norm = url.strip().rstrip("/").lower()
    return norm.replace("://twitter.com/", "://x.com/")


def _gh_api(
    args: Sequence[str],
    *,
    stdin_text: str | None = None,
    gh_token: str | None = None,
) -> subprocess.CompletedProcess[str]:
    """Invoke `gh api` pinned explicitly to github.com."""
    env = dict(os.environ)
    if gh_token:
        env["GH_TOKEN"] = gh_token
    return subprocess.run(
        ["gh", "api", "--hostname", GITHUB_HOST, *args],
        input=stdin_text,
        check=False,
        capture_output=True,
        text=True,
        env=env,
    )


def sync_github(ssot: SsotProfile, *, apply: bool) -> SyncResult:
    """Audit or patch GitHub /user and /user/social_accounts via gh CLI."""
    if shutil.which("gh") is None:
        print("[github] SKIP: `gh` CLI not found on PATH")
        return SyncResult()

    gh_profile_token = os.environ.get("GH_PROFILE_TOKEN") or None
    if os.environ.get("GITHUB_ACTIONS") == "true" and not gh_profile_token:
        print("[github] SKIP: GH_PROFILE_TOKEN not set in GitHub Actions")
        return SyncResult()

    # Verify authenticated identity against canonical SSOT owner before any write.
    id_proc = _gh_api(["/user"], gh_token=gh_profile_token)
    if id_proc.returncode != 0:
        print(f"[github] WARN: cannot read /user ({id_proc.stderr.strip()})")
        return SyncResult(errors=1)

    try:
        user_data = json.loads(id_proc.stdout)
    except json.JSONDecodeError as exc:
        print(f"[github] WARN: invalid JSON from /user ({exc})")
        return SyncResult(errors=1)
    if not isinstance(user_data, dict):
        print("[github] WARN: unexpected /user payload shape")
        return SyncResult(errors=1)

    actual_login = str(user_data.get("login") or "")
    if actual_login.lower() != ssot.github_login.lower():
        print(
            f"[github] ERROR: authenticated as {actual_login!r}, "
            f"expected {ssot.github_login!r}; refusing to sync"
        )
        return SyncResult(errors=1)

    soc_proc = _gh_api(["/user/social_accounts"], gh_token=gh_profile_token)
    if soc_proc.returncode != 0:
        print(
            f"[github] WARN: cannot read /user/social_accounts ({soc_proc.stderr.strip()})"
        )
        return SyncResult(errors=1)

    try:
        soc_raw = json.loads(soc_proc.stdout)
    except json.JSONDecodeError as exc:
        print(f"[github] WARN: invalid JSON from /user/social_accounts ({exc})")
        return SyncResult(errors=1)
    if not isinstance(soc_raw, list):
        print("[github] WARN: unexpected /user/social_accounts payload shape")
        return SyncResult(errors=1)

    current_urls = [
        str(item["url"]) for item in soc_raw if isinstance(item, dict) and "url" in item
    ]
    want_norm = {_norm_url(u): u for u in ssot.desired_github_socials}
    seen_norm: set[str] = set()
    to_remove: list[str] = []
    for url in current_urls:
        norm = _norm_url(url)
        if norm not in want_norm or norm in seen_norm:
            to_remove.append(url)
        else:
            seen_norm.add(norm)
    to_add = [orig for norm, orig in want_norm.items() if norm not in seen_norm]

    drift_count = 0
    socials_updated = False
    if not to_remove and not to_add:
        print("[github] OK: /user/social_accounts match SSOT")
    elif not apply:
        drift_count += len(to_remove) + len(to_add)
        if to_remove:
            print(f"[github] DRIFT social_accounts extra: {to_remove}")
        if to_add:
            print(f"[github] DRIFT social_accounts missing: {to_add}")
    else:
        if to_remove:
            del_proc = _gh_api(
                ["-X", "DELETE", "/user/social_accounts", "--input", "-"],
                stdin_text=json.dumps({"account_urls": to_remove}),
                gh_token=gh_profile_token,
            )
            if del_proc.returncode != 0:
                print(
                    "[github] ERROR removing /user/social_accounts: "
                    f"{del_proc.stderr.strip()}"
                )
                return SyncResult(errors=1)
        if to_add:
            add_proc = _gh_api(
                ["-X", "POST", "/user/social_accounts", "--input", "-"],
                stdin_text=json.dumps({"account_urls": to_add}),
                gh_token=gh_profile_token,
            )
            if add_proc.returncode != 0:
                print(
                    "[github] ERROR adding /user/social_accounts: "
                    f"{add_proc.stderr.strip()}"
                )
                return SyncResult(errors=1)
        socials_updated = True
        print(
            f"[github] UPDATED /user/social_accounts (+{len(to_add)} / -{len(to_remove)})"
        )

    if socials_updated:
        refreshed = _gh_api(["/user"], gh_token=gh_profile_token)
        if refreshed.returncode != 0:
            print(f"[github] WARN: cannot re-read /user ({refreshed.stderr.strip()})")
            return SyncResult(errors=1)
        try:
            refreshed_data = json.loads(refreshed.stdout)
        except json.JSONDecodeError as exc:
            print(f"[github] WARN: invalid JSON re-reading /user ({exc})")
            return SyncResult(errors=1)
        if not isinstance(refreshed_data, dict):
            print("[github] WARN: unexpected /user payload shape")
            return SyncResult(errors=1)
        user_data = refreshed_data

    expected_fields = {
        "name": ssot.name,
        "bio": ssot.github_bio,
        "blog": ssot.site_url,
        "company": ssot.github_company,
        "twitter_username": ssot.twitter_username,
    }
    drifted = {
        key: (user_data.get(key), want)
        for key, want in expected_fields.items()
        if (user_data.get(key) or "") != want
    }

    if not drifted:
        print("[github] OK: /user profile fields match SSOT")
        return SyncResult(drift=drift_count)

    if not apply:
        for key, (got, want) in drifted.items():
            print(f"[github] DRIFT /user.{key}: got={got!r} want={want!r}")
        return SyncResult(drift=drift_count + len(drifted))

    patchable = {
        key: want for key, (_, want) in drifted.items() if key != "twitter_username"
    }
    errors = 0
    if patchable:
        patch_args = ["-X", "PATCH", "/user"]
        for key, want in patchable.items():
            patch_args.extend(["-f", f"{key}={want}"])
        patch = _gh_api(patch_args, gh_token=gh_profile_token)
        if patch.returncode != 0:
            print(
                "[github] ERROR patching /user (run `gh auth refresh -h github.com -s user`): "
                f"{patch.stderr.strip()}"
            )
            return SyncResult(errors=1)
        print(f"[github] UPDATED /user fields: {', '.join(patchable)}")

    if "twitter_username" in drifted:
        print(
            "[github] WARN: /user.twitter_username still differs after social_accounts sync; "
            "verify X/Twitter entry in /user/social_accounts"
        )
        errors += 1

    return SyncResult(errors=errors)


def _next_link_url(link_header: str | None) -> str | None:
    """Extract RFC 5988 rel='next' URL from an HTTP Link header, if present."""
    if not link_header:
        return None
    match = re.search(r'<([^>]+)>\s*;\s*rel="next"', link_header)
    return match.group(1) if match else None


def list_public_hf_repos(author: str = "kleinbem") -> list[HfRepoSpec]:
    """List public models, datasets, and spaces owned by author on Hugging Face."""
    specs: list[HfRepoSpec] = []
    for api_plural, singular in (
        ("models", "model"),
        ("datasets", "dataset"),
        ("spaces", "space"),
    ):
        next_url: str | None = (
            f"https://huggingface.co/api/{api_plural}?author={author}&limit=1000"
        )
        pages = 0
        while next_url and pages < 20:
            pages += 1
            body, link_hdr = _fetch_https_response(next_url)
            payload = json.loads(body)
            if isinstance(payload, list):
                specs.extend(
                    HfRepoSpec(
                        repo_type=singular, api_plural=api_plural, repo_id=item["id"]
                    )
                    for item in payload
                    if isinstance(item, dict) and isinstance(item.get("id"), str)
                )
            next_url = _next_link_url(link_hdr)
    return specs


def _fetch_hf_main_sha(spec: HfRepoSpec) -> str:
    """Return the current `main` commit SHA for a Hugging Face repository."""
    meta = _fetch_json(
        f"https://huggingface.co/api/{spec.api_plural}/{spec.repo_id}/revision/main"
    )
    if isinstance(meta, dict) and isinstance(meta.get("sha"), str) and meta["sha"]:
        return meta["sha"]
    raise ValueError(f"Missing main revision SHA for {spec.repo_type}:{spec.repo_id}")


def inject_hf_backlink(markdown: str, backlink_line: str) -> str:
    """Insert backlink_line right below the first `# Heading` without touching YAML frontmatter."""
    if "kleinbem.dev" in markdown:
        return markdown

    fm_match = re.match(
        r"\A(---\r?\n.*?\r?\n---(?:\r?\n|\Z))", markdown, flags=re.DOTALL
    )
    frontmatter = fm_match.group(1) if fm_match else ""
    body = markdown[len(frontmatter) :]

    lines = body.splitlines(keepends=True)
    fence_marker: str | None = None
    for idx, line in enumerate(lines):
        fence_match = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})", line)
        if fence_match:
            tok = fence_match.group(1)
            if fence_marker is None:
                fence_marker = tok
            elif tok[0] == fence_marker[0] and len(tok) >= len(fence_marker):
                fence_marker = None
            continue
        if fence_marker is None and line.startswith("# "):
            insert_at = idx + 1
            while insert_at < len(lines) and lines[insert_at].strip() == "":
                insert_at += 1
            prefix = "" if (insert_at > idx + 1) else "\n"
            suffix = (
                "\n"
                if (insert_at < len(lines) and not lines[insert_at].startswith("- "))
                else ""
            )
            lines.insert(insert_at, f"{prefix}{backlink_line}\n{suffix}")
            return frontmatter + "".join(lines)

    lead_sep = "\n" if (frontmatter and not frontmatter.endswith(("\n", "\r"))) else ""
    body_sep = "\n" if body else ""
    return f"{frontmatter}{lead_sep}\n{backlink_line}\n{body_sep}{body}"


def _resolve_hf_token() -> str | None:
    """Resolve HF write token from HF_CARDS_TOKEN, HF_TOKEN, or local cache file."""
    for env_name in ("HF_CARDS_TOKEN", "HF_TOKEN"):
        val = os.environ.get(env_name, "").strip()
        if val:
            return val
    if os.environ.get("GITHUB_ACTIONS") == "true":
        return None
    cache_tok = Path.home() / ".cache" / "huggingface" / "token"
    if cache_tok.is_file():
        val = cache_tok.read_text(encoding="utf-8").strip()
        if val:
            return val
    return None


def _build_hf_commit_ndjson(
    *, summary: str, parent_commit: str, path_in_repo: str, content_text: str
) -> bytes:
    """Build an atomic Hugging Face Hub NDJSON commit payload pinned to parent_commit."""
    header = json.dumps(
        {
            "key": "header",
            "value": {
                "summary": summary,
                "parentCommit": parent_commit,
            },
        }
    )
    file_op = json.dumps(
        {
            "key": "file",
            "value": {
                "path": path_in_repo,
                "encoding": "base64",
                "content": base64.b64encode(content_text.encode()).decode("ascii"),
            },
        }
    )
    return f"{header}\n{file_op}\n".encode()


def sync_huggingface_cards(*, apply: bool) -> SyncResult:
    """Audit or atomically commit kleinbem.dev backlinks across public Hugging Face cards."""
    try:
        repos = list_public_hf_repos("kleinbem")
    except (http.client.HTTPException, OSError, ValueError) as exc:
        print(f"[hf] WARN: cannot list public repos ({exc})")
        return SyncResult(errors=1)

    failures = 0
    missing: list[tuple[HfRepoSpec, str | None]] = []

    for spec in repos:
        prefix = "" if spec.repo_type == "model" else f"{spec.repo_type}s/"
        raw_url = f"https://huggingface.co/{prefix}{spec.repo_id}/raw/main/README.md"
        try:
            readme = _fetch_https_text(raw_url, timeout_s=15.0)
        except HttpStatusError as exc:
            if exc.status == 404:
                missing.append((spec, None))
                if not apply:
                    print(
                        f"[hf] DRIFT: {spec.repo_type}:{spec.repo_id} has no README.md"
                    )
                continue
            print(
                f"[hf] WARN {spec.repo_type}:{spec.repo_id}: cannot fetch README ({exc})"
            )
            failures += 1
            continue
        except (http.client.HTTPException, OSError, ValueError) as exc:
            print(
                f"[hf] WARN {spec.repo_type}:{spec.repo_id}: cannot fetch README ({exc})"
            )
            failures += 1
            continue

        if "kleinbem.dev" in readme:
            print(f"[hf] OK: {spec.repo_type}:{spec.repo_id} links to kleinbem.dev")
        else:
            missing.append((spec, readme))
            if not apply:
                print(
                    f"[hf] DRIFT: {spec.repo_type}:{spec.repo_id} missing kleinbem.dev backlink"
                )

    if not missing or not apply:
        return SyncResult(errors=failures, drift=len(missing))

    hf_token = _resolve_hf_token()
    if not hf_token:
        print(
            f"[hf] SKIP apply: HF_CARDS_TOKEN not set ({len(missing)} card(s) still missing backlinks)"
        )
        return SyncResult(errors=failures, drift=len(missing))

    remaining_drift = 0
    for spec, _ in missing:
        try:
            base_sha = _fetch_hf_main_sha(spec)
        except (http.client.HTTPException, OSError, ValueError) as exc:
            print(
                f"[hf] ERROR reading main SHA for {spec.repo_type}:{spec.repo_id}: {exc}"
            )
            failures += 1
            remaining_drift += 1
            continue

        prefix = "" if spec.repo_type == "model" else f"{spec.repo_type}s/"
        pinned_url = (
            f"https://huggingface.co/{prefix}{spec.repo_id}/raw/{base_sha}/README.md"
        )
        try:
            original: str | None = _fetch_https_text(pinned_url, timeout_s=15.0)
        except HttpStatusError as exc:
            if exc.status == 404:
                original = None
            else:
                print(
                    f"[hf] ERROR fetching pinned README for {spec.repo_type}:{spec.repo_id}: {exc}"
                )
                failures += 1
                remaining_drift += 1
                continue
        except (http.client.HTTPException, OSError, ValueError) as exc:
            print(
                f"[hf] ERROR fetching pinned README for {spec.repo_type}:{spec.repo_id}: {exc}"
            )
            failures += 1
            remaining_drift += 1
            continue

        line = HF_SPECIAL_BACKLINKS.get(spec.repo_id, HF_DEFAULT_BACKLINK)
        if original is None:
            updated = f"# {spec.repo_id}\n\n{line}\n"
        else:
            updated = inject_hf_backlink(original, line)
            if updated == original:
                print(
                    f"[hf] OK: {spec.repo_type}:{spec.repo_id} already links to kleinbem.dev"
                )
                continue

        payload = _build_hf_commit_ndjson(
            summary="docs: add kleinbem.dev backlink",
            parent_commit=base_sha,
            path_in_repo="README.md",
            content_text=updated,
        )
        commit_url = (
            f"https://huggingface.co/api/{spec.api_plural}/{spec.repo_id}/commit/main"
        )
        try:
            _https_request(
                "POST",
                commit_url,
                headers={
                    "Authorization": f"Bearer {hf_token}",
                    "Content-Type": "application/x-ndjson",
                },
                body_bytes=payload,
                timeout_s=20.0,
            )
            print(f"[hf] UPDATED: {spec.repo_type}:{spec.repo_id}")
        except (http.client.HTTPException, OSError, ValueError) as exc:
            print(
                f"[hf] ERROR committing {spec.repo_type}:{spec.repo_id}: {exc} "
                "(check HF_CARDS_TOKEN repo-write permission)"
            )
            failures += 1
            remaining_drift += 1

    return SyncResult(errors=failures, drift=remaining_drift)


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
    draft: bool = False,
) -> SyncResult:
    """Syndicate published kleinbem-site blog posts to DEV.to with canonical_url."""
    api_key = os.environ.get("DEVTO_API_KEY") or None
    if not api_key:
        print("[dev.to] SKIP syndication: DEVTO_API_KEY not set")
        return SyncResult()

    headers = {
        "api-key": api_key,
        "Accept": "application/vnd.forem.api-v1+json",
    }
    try:
        me = _fetch_json("https://dev.to/api/users/me", headers=headers)
    except (http.client.HTTPException, OSError, ValueError) as exc:
        print(f"[dev.to] WARN: cannot verify authenticated user ({exc})")
        return SyncResult(errors=1)
    if not isinstance(me, dict) or me.get("username") != expected_username:
        print(
            f"[dev.to] ERROR: DEVTO_API_KEY belongs to {me.get('username') if isinstance(me, dict) else None!r}, "
            f"expected {expected_username!r}; refusing to write"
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
            print(f"[dev.to] WARN: cannot list existing articles ({exc})")
            return SyncResult(errors=1)
        if not isinstance(page_raw, list):
            print("[dev.to] WARN: unexpected /api/articles/me/all payload")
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
                print(f"[dev.to] DRIFT: /blog/{post.slug} not yet syndicated")
                drift += 1
                continue
            if want_published and not _canonical_url_is_live(post.canonical_url):
                print(
                    f"[dev.to] DRIFT: skipping /blog/{post.slug} — canonical URL is not live yet ({post.canonical_url})"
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
                print(f"[dev.to] CREATED: /blog/{post.slug}")
            except (http.client.HTTPException, OSError, ValueError) as exc:
                print(f"[dev.to] ERROR creating /blog/{post.slug}: {exc}")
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
            print(f"[dev.to] OK: /blog/{post.slug} matches canonical post")
            continue
        if not apply:
            print(
                f"[dev.to] DRIFT: /blog/{post.slug} content/metadata differs on DEV.to"
            )
            drift += 1
            continue
        if (
            want_published
            and not bool(existing.get("published"))
            and not _canonical_url_is_live(post.canonical_url)
        ):
            print(
                f"[dev.to] DRIFT: skipping /blog/{post.slug} — canonical URL is not live yet ({post.canonical_url})"
            )
            drift += 1
            continue

        article_id = existing.get("id")
        if not isinstance(article_id, int):
            print(f"[dev.to] ERROR: missing integer article id for /blog/{post.slug}")
            errors += 1
            continue
        try:
            _https_request(
                "PUT",
                f"https://dev.to/api/articles/{article_id}",
                headers=write_headers,
                body_bytes=json.dumps(article_payload).encode(),
            )
            print(f"[dev.to] UPDATED: /blog/{post.slug} (id={article_id})")
        except (http.client.HTTPException, OSError, ValueError) as exc:
            print(f"[dev.to] ERROR updating /blog/{post.slug}: {exc}")
            errors += 1

    active_canonicals = {_norm_url(post.canonical_url) for post in posts}
    site_blog_prefix = f"{_norm_url(f'{SITE_URL}/blog')}/"
    for canonical, item in by_canonical.items():
        if (
            canonical.startswith(site_blog_prefix)
            and canonical not in active_canonicals
            and bool(item.get("published"))
        ):
            print(
                f"[dev.to] DRIFT: published DEV.to article {canonical} is no longer in published posts (withdraw manually if intended)"
            )
            drift += 1

    return SyncResult(errors=errors, drift=drift)


def _readme_links_post(content: str, slug: str) -> bool:
    """Return True when README content links to the exact canonical blog slug."""
    pattern = rf"{re.escape(SITE_URL)}/blog/{re.escape(slug)}(?![A-Za-z0-9_-])"
    return re.search(pattern, content) is not None


def check_profile_readmes(posts: Sequence[BlogPostMeta]) -> SyncResult:
    """Verify published blog posts are cross-linked from personal and org GitHub READMEs."""
    errors = 0
    drift = 0
    for label, raw_url in PROFILE_READMES:
        try:
            content = _fetch_https_text(raw_url, timeout_s=15.0)
        except (http.client.HTTPException, OSError, ValueError) as exc:
            print(f"[readme] WARN: cannot fetch {label} ({exc})")
            errors += 1
            continue

        missing_slugs = [
            p.slug for p in posts if not _readme_links_post(content, p.slug)
        ]
        if not missing_slugs:
            print(f"[readme] OK: {label} links all {len(posts)} published blog post(s)")
        else:
            drift += len(missing_slugs)
            print(
                f"[readme] DRIFT: {label} missing blog link(s): {', '.join(missing_slugs)}"
            )

    return SyncResult(errors=errors, drift=drift)


def check_public_web_profiles() -> SyncResult:
    """Read-only status check for public JSON profiles without local write tokens."""
    errors = 0
    drift = 0
    try:
        devto = _fetch_json("https://dev.to/api/users/by_username?url=kleinbem")
        if isinstance(devto, dict):
            summary = devto.get("summary")
            website = devto.get("website_url")
            if summary and website and "kleinbem.dev" in str(website):
                print("[dev.to] OK: bio and website_url populated")
            else:
                drift += 1
                print(
                    f"[dev.to] MANUAL: summary={bool(summary)} website_url={website!r}"
                )
    except (http.client.HTTPException, OSError, ValueError) as exc:
        print(f"[dev.to] WARN: {exc}")
        errors += 1

    try:
        disc = _fetch_json("https://discourse.nixos.org/u/kleinbem.json")
        if isinstance(disc, dict) and isinstance(disc.get("user"), dict):
            user = disc["user"]
            if user.get("profile_hidden") is True:
                drift += 1
                print(
                    "[discourse.nixos.org] MANUAL: profile_hidden=True (uncheck in Preferences -> Interface)"
                )
            else:
                print("[discourse.nixos.org] OK: public profile visible")
    except (http.client.HTTPException, OSError, ValueError) as exc:
        print(f"[discourse.nixos.org] WARN: {exc}")
        errors += 1

    return SyncResult(errors=errors, drift=drift)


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
