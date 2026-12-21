#!/usr/bin/env python3
"""Sync and audit external developer profiles from kleinbem-site SSOT data.

Reads `src/lib/data/{site,links}.ts` via Node 22 (`--experimental-strip-types`)
and checks or updates API-accessible profiles:
  - GitHub account metadata (`/user` and `/user/social_accounts` via `gh api`)
  - Public Hugging Face model/dataset/Space README backlinks (via `hf` CLI)
  - Read-only drift checks on DEV.to and NixOS Discourse public JSON endpoints

Usage:
  python3 scripts/sync_profiles.py           # dry-run drift report (default)
  python3 scripts/sync_profiles.py --apply   # apply GitHub + Hugging Face updates
"""

from __future__ import annotations

import argparse
import http.client
import json
import re
import shutil
import subprocess
import tempfile
import urllib.parse
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

SITE_URL: Final[str] = "https://www.kleinbem.dev"
BLOG_LAYERSTREAM: Final[str] = f"{SITE_URL}/blog/layerstream-orin-nano-benchmarks"
BLOG_DISTILL: Final[str] = f"{SITE_URL}/blog/mesh-distill-plugin-orin-nano"
GITHUB_COMPANY: Final[str] = "@kleinbem-dev"
GITHUB_BIO: Final[str] = (
    "Systems & AI infrastructure engineer: open-weight LLM inference & "
    "post-training on constrained/idle GPUs, Linux platforms. "
    "Mesh-LLM & Nixpkgs maintainer."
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


@dataclass(frozen=True, slots=True)
class SsotProfile:
    """Canonical profile metadata loaded from src/lib/data/{site,links}.ts."""

    name: str
    site_url: str
    twitter_username: str
    github_company: str
    github_bio: str
    desired_github_socials: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class HfRepoSpec:
    """A public Hugging Face repository owned by kleinbem."""

    repo_type: str
    repo_id: str


def _fetch_https_text(
    url: str, *, timeout_s: float = 10.0, max_redirects: int = 3
) -> str:
    """Fetch UTF-8 text exclusively over HTTPS, following up to max_redirects."""
    current = url
    for _ in range(max_redirects + 1):
        parts = urllib.parse.urlsplit(current)
        if parts.scheme != "https" or not parts.netloc:
            raise ValueError(f"Expected https:// URL with host, got {current!r}")
        path = parts.path or "/"
        if parts.query:
            path = f"{path}?{parts.query}"

        conn = http.client.HTTPSConnection(parts.netloc, timeout=timeout_s)
        try:
            conn.request(
                "GET", path, headers={"User-Agent": "kleinbem-profile-sync/1.0"}
            )
            resp = conn.getresponse()
            status = resp.status
            location = resp.getheader("Location")
            body = resp.read()
        finally:
            conn.close()

        if status in (301, 302, 303, 307, 308) and location:
            current = urllib.parse.urljoin(current, location)
            continue
        if not (200 <= status < 300):
            raise OSError(f"HTTP {status} for {current}")
        return body.decode("utf-8")

    raise OSError(f"Too many redirects fetching {url}")


def _fetch_json(url: str, *, timeout_s: float = 10.0) -> object:
    """Fetch and decode JSON from an HTTPS endpoint."""
    return json.loads(_fetch_https_text(url, timeout_s=timeout_s))


def load_ssot(repo_root: Path) -> SsotProfile:
    """Load canonical profile values from TypeScript SSOT modules via Node 22."""
    data_dir = (repo_root / "src" / "lib" / "data").resolve()
    node_code = (
        f"import {{ site }} from 'file://{data_dir}/site.ts';"
        f"import {{ links }} from 'file://{data_dir}/links.ts';"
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
        site_url=SITE_URL,
        twitter_username=twitter_username,
        github_company=GITHUB_COMPANY,
        github_bio=GITHUB_BIO,
        desired_github_socials=tuple(desired_socials),
    )


def _norm_url(url: str) -> str:
    norm = url.strip().rstrip("/").lower()
    return norm.replace("://twitter.com/", "://x.com/")


def sync_github(ssot: SsotProfile, *, apply: bool) -> int:
    """Audit or patch GitHub /user and /user/social_accounts via gh CLI."""
    if shutil.which("gh") is None:
        print("[github] SKIP: `gh` CLI not found on PATH")
        return 0

    soc_proc = subprocess.run(
        ["gh", "api", "/user/social_accounts"],
        check=False,
        capture_output=True,
        text=True,
    )
    if soc_proc.returncode != 0:
        print(
            f"[github] WARN: cannot read /user/social_accounts ({soc_proc.stderr.strip()})"
        )
        return 1

    soc_raw = json.loads(soc_proc.stdout)
    if not isinstance(soc_raw, list):
        raise TypeError("Unexpected /user/social_accounts payload")
    current_urls = [
        str(item["url"]) for item in soc_raw if isinstance(item, dict) and "url" in item
    ]
    current_norm = {_norm_url(u): u for u in current_urls}
    want_norm = {_norm_url(u): u for u in ssot.desired_github_socials}
    to_remove = [orig for norm, orig in current_norm.items() if norm not in want_norm]
    to_add = [orig for norm, orig in want_norm.items() if norm not in current_norm]

    if not to_remove and not to_add:
        print("[github] OK: /user/social_accounts match SSOT")
    elif not apply:
        if to_remove:
            print(f"[github] DRIFT social_accounts extra: {to_remove}")
        if to_add:
            print(f"[github] DRIFT social_accounts missing: {to_add}")
    else:
        if to_remove:
            del_proc = subprocess.run(
                ["gh", "api", "-X", "DELETE", "/user/social_accounts", "--input", "-"],
                input=json.dumps({"account_urls": to_remove}),
                check=False,
                capture_output=True,
                text=True,
            )
            if del_proc.returncode != 0:
                print(
                    "[github] ERROR removing /user/social_accounts: "
                    f"{del_proc.stderr.strip()}"
                )
                return 1
        if to_add:
            add_proc = subprocess.run(
                ["gh", "api", "-X", "POST", "/user/social_accounts", "--input", "-"],
                input=json.dumps({"account_urls": to_add}),
                check=False,
                capture_output=True,
                text=True,
            )
            if add_proc.returncode != 0:
                print(
                    "[github] ERROR adding /user/social_accounts: "
                    f"{add_proc.stderr.strip()}"
                )
                return 1
        print(
            f"[github] UPDATED /user/social_accounts (+{len(to_add)} / -{len(to_remove)})"
        )

    proc = subprocess.run(
        ["gh", "api", "/user"],
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        print(f"[github] WARN: cannot read /user ({proc.stderr.strip()})")
        return 1

    user_data = json.loads(proc.stdout)
    if not isinstance(user_data, dict):
        raise TypeError("Unexpected /user payload")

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
    elif not apply:
        for key, (got, want) in drifted.items():
            print(f"[github] DRIFT /user.{key}: got={got!r} want={want!r}")
    else:
        cmd = ["gh", "api", "-X", "PATCH", "/user"]
        for key, want in expected_fields.items():
            if key != "twitter_username":
                cmd.extend(["-f", f"{key}={want}"])
        patch = subprocess.run(cmd, check=False, capture_output=True, text=True)
        if patch.returncode != 0:
            print(
                "[github] ERROR patching /user (run `gh auth refresh -h github.com -s user`): "
                f"{patch.stderr.strip()}"
            )
            return 1
        print(f"[github] UPDATED /user fields: {', '.join(drifted)}")

    return 0


def list_public_hf_repos(author: str = "kleinbem") -> list[HfRepoSpec]:
    """List public models, datasets, and spaces owned by author on Hugging Face."""
    specs: list[HfRepoSpec] = []
    for api_plural, singular in (
        ("models", "model"),
        ("datasets", "dataset"),
        ("spaces", "space"),
    ):
        payload = _fetch_json(
            f"https://huggingface.co/api/{api_plural}?author={author}"
        )
        if isinstance(payload, list):
            specs.extend(
                HfRepoSpec(repo_type=singular, repo_id=item["id"])
                for item in payload
                if isinstance(item, dict) and isinstance(item.get("id"), str)
            )
    return specs


def inject_hf_backlink(markdown: str, backlink_line: str) -> str:
    """Insert backlink_line right below the first `# Heading` without touching YAML frontmatter."""
    if "kleinbem.dev" in markdown:
        return markdown

    # Split optional leading YAML frontmatter (`---\n...\n---\n`) untouched.
    fm_match = re.match(r"\A(---\r?\n.*?\r?\n---\r?\n)", markdown, flags=re.DOTALL)
    frontmatter = fm_match.group(1) if fm_match else ""
    body = markdown[len(frontmatter) :]

    lines = body.splitlines(keepends=True)
    for idx, line in enumerate(lines):
        if line.startswith("# "):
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

    return f"{frontmatter}\n{backlink_line}\n{body}"


def sync_huggingface_cards(*, apply: bool) -> int:
    """Audit or add kleinbem.dev backlinks across all public Hugging Face cards."""
    try:
        repos = list_public_hf_repos("kleinbem")
    except (http.client.HTTPException, OSError, ValueError) as exc:
        print(f"[hf] WARN: cannot list public repos ({exc})")
        return 1

    missing: list[HfRepoSpec] = []

    for spec in repos:
        prefix = "" if spec.repo_type == "model" else f"{spec.repo_type}s/"
        raw_url = f"https://huggingface.co/{prefix}{spec.repo_id}/raw/main/README.md"
        try:
            readme = _fetch_https_text(raw_url, timeout_s=10.0)
        except (http.client.HTTPException, OSError, ValueError) as exc:
            print(
                f"[hf] WARN {spec.repo_type}:{spec.repo_id}: cannot fetch README ({exc})"
            )
            continue

        if "kleinbem.dev" in readme:
            print(f"[hf] OK: {spec.repo_type}:{spec.repo_id} links to kleinbem.dev")
        else:
            missing.append(spec)
            if not apply:
                print(
                    f"[hf] DRIFT: {spec.repo_type}:{spec.repo_id} missing kleinbem.dev backlink"
                )

    if not missing or not apply:
        return 0

    if shutil.which("hf") is None:
        print("[hf] ERROR: `hf` CLI not found on PATH")
        return 1

    failures = 0
    with tempfile.TemporaryDirectory(prefix="hf-card-sync-") as tmp:
        tmp_root = Path(tmp)
        for spec in missing:
            target_dir = (
                tmp_root / f"{spec.repo_type}__{spec.repo_id.replace('/', '__')}"
            )
            target_dir.mkdir(parents=True, exist_ok=True)
            dl = subprocess.run(
                [
                    "hf",
                    "download",
                    "--repo-type",
                    spec.repo_type,
                    spec.repo_id,
                    "README.md",
                    "--local-dir",
                    str(target_dir),
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            if dl.returncode != 0:
                print(f"[hf] ERROR downloading {spec.repo_id}: {dl.stderr.strip()}")
                failures += 1
                continue

            readme_path = target_dir / "README.md"
            original = readme_path.read_text(encoding="utf-8")
            line = HF_SPECIAL_BACKLINKS.get(spec.repo_id, HF_DEFAULT_BACKLINK)
            updated = inject_hf_backlink(original, line)
            if updated == original:
                print(
                    f"[hf] OK: {spec.repo_type}:{spec.repo_id} already links to kleinbem.dev"
                )
                continue
            readme_path.write_text(updated, encoding="utf-8")

            up = subprocess.run(
                [
                    "hf",
                    "upload",
                    spec.repo_id,
                    str(readme_path),
                    "README.md",
                    "--repo-type",
                    spec.repo_type,
                    "--commit-message",
                    "docs: add kleinbem.dev backlink",
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            if up.returncode != 0:
                print(
                    f"[hf] ERROR uploading {spec.repo_type}:{spec.repo_id} "
                    "(run `hf auth login --force` to refresh write token)"
                )
                failures += 1
            else:
                print(f"[hf] UPDATED: {spec.repo_type}:{spec.repo_id}")

    return 1 if failures else 0


def check_public_web_profiles() -> None:
    """Read-only status check for public JSON profiles without local write tokens."""
    try:
        devto = _fetch_json("https://dev.to/api/users/by_username?url=kleinbem")
        if isinstance(devto, dict):
            summary = devto.get("summary")
            website = devto.get("website_url")
            if summary and website and "kleinbem.dev" in str(website):
                print("[dev.to] OK: bio and website_url populated")
            else:
                print(
                    f"[dev.to] MANUAL: summary={bool(summary)} website_url={website!r}"
                )
    except (http.client.HTTPException, OSError, ValueError) as exc:
        print(f"[dev.to] WARN: {exc}")

    try:
        disc = _fetch_json("https://discourse.nixos.org/u/kleinbem.json")
        if isinstance(disc, dict) and isinstance(disc.get("user"), dict):
            user = disc["user"]
            if user.get("profile_hidden") is True:
                print(
                    "[discourse.nixos.org] MANUAL: profile_hidden=True (uncheck in Preferences -> Interface)"
                )
            else:
                print("[discourse.nixos.org] OK: public profile visible")
    except (http.client.HTTPException, OSError, ValueError) as exc:
        print(f"[discourse.nixos.org] WARN: {exc}")


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Apply changes to API-backed profiles (default is read-only drift report).",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """Entry point."""
    args = parse_args(argv)
    repo_root = Path(__file__).resolve().parent.parent
    ssot = load_ssot(repo_root)

    rc_gh = sync_github(ssot, apply=args.apply)
    rc_hf = sync_huggingface_cards(apply=args.apply)
    check_public_web_profiles()
    return 1 if (rc_gh or rc_hf) else 0


if __name__ == "__main__":
    raise SystemExit(main())
