"""TypeScript SSOT loader and blog Markdown/YAML frontmatter parser."""

from __future__ import annotations

import json
import re
import subprocess
from collections.abc import Sequence
from datetime import date
from pathlib import Path

from .models import (
    DEFAULT_DEVTO_TAGS,
    SITE_URL,
    BlogPostMeta,
    SsotProfile,
)


def load_ssot(repo_root: Path) -> SsotProfile:
    """Load canonical profile values from TypeScript SSOT modules via Node 22."""
    data_dir = (repo_root / "src" / "lib" / "data").resolve()
    site_uri_js = json.dumps((data_dir / "site.ts").as_uri())
    links_uri_js = json.dumps((data_dir / "links.ts").as_uri())
    brand_uri_js = json.dumps((data_dir / "brand.ts").as_uri())
    node_code = (
        f"import {{ site }} from {site_uri_js};"
        f"import {{ links }} from {links_uri_js};"
        f"import {{ brandField }} from {brand_uri_js};"
        "const github = { bio: brandField('github', 'bio'),"
        " company: brandField('github', 'company') };"
        "console.log(JSON.stringify({ site, links, github }));"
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
    github_raw = parsed.get("github")
    if (
        not isinstance(site_raw, dict)
        or not isinstance(links_raw, list)
        or not isinstance(github_raw, dict)
    ):
        raise TypeError("Malformed site, links or brand export in SSOT")
    github_bio = github_raw.get("bio")
    github_company = github_raw.get("company")
    if not isinstance(github_bio, str) or not isinstance(github_company, str):
        raise TypeError("Malformed GitHub copy in brand.ts")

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
        github_company=github_company,
        github_bio=github_bio,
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


def _iso_date(value: str) -> date | None:
    """Return the day of an ISO date or datetime, or None if it is neither."""
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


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
    attribution = (
        f"*Originally published at [{canonical_url.removeprefix('https://www.')}]"
        f"({canonical_url}).*\n\n"
    )
    return BlogPostMeta(
        slug=slug,
        title=title,
        description=description,
        canonical_url=canonical_url,
        tags=_normalize_devto_tags(tags),
        body_markdown=f"{attribution}{body}\n",
        published=_iso_date(meta.get("pubDate", "")),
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
