"""Hugging Face Hub README card backlink audit and atomic NDJSON sync."""

from __future__ import annotations

import base64
import http.client
import json
import os
import re
from pathlib import Path

from .http import (
    _fetch_https_response,
    _fetch_https_text,
    _fetch_json,
    _https_request,
    _next_link_url,
)
from .models import (
    HF_DEFAULT_BACKLINK,
    HF_SPECIAL_BACKLINKS,
    HfRepoSpec,
    HttpStatusError,
    Platform,
    Status,
    SyncResult,
)
from .report import Report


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


def sync_huggingface_cards(*, apply: bool, report: Report) -> SyncResult:
    """Audit or atomically commit kleinbem.dev backlinks across public Hugging Face cards."""
    try:
        repos = list_public_hf_repos("kleinbem")
    except (http.client.HTTPException, OSError, ValueError) as exc:
        report.add(
            Platform.HUGGING_FACE, Status.ERROR, f"cannot list public repos ({exc})"
        )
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
                    report.add(
                        Platform.HUGGING_FACE,
                        Status.DRIFT,
                        f"{spec.repo_type}:{spec.repo_id} has no README.md",
                    )
                continue
            report.add(
                Platform.HUGGING_FACE,
                Status.ERROR,
                f"{spec.repo_type}:{spec.repo_id}: cannot fetch README ({exc})",
            )
            failures += 1
            continue
        except (http.client.HTTPException, OSError, ValueError) as exc:
            report.add(
                Platform.HUGGING_FACE,
                Status.ERROR,
                f"{spec.repo_type}:{spec.repo_id}: cannot fetch README ({exc})",
            )
            failures += 1
            continue

        if "kleinbem.dev" in readme:
            report.add(
                Platform.HUGGING_FACE,
                Status.OK,
                f"{spec.repo_type}:{spec.repo_id} links to kleinbem.dev",
            )
        else:
            missing.append((spec, readme))
            if not apply:
                report.add(
                    Platform.HUGGING_FACE,
                    Status.DRIFT,
                    f"{spec.repo_type}:{spec.repo_id} missing kleinbem.dev backlink",
                )

    if not missing or not apply:
        return SyncResult(errors=failures, drift=len(missing))

    hf_token = _resolve_hf_token()
    if not hf_token:
        report.add(
            Platform.HUGGING_FACE,
            Status.DRIFT,
            f"HF_CARDS_TOKEN not set: {len(missing)} card(s) still missing backlinks",
        )
        return SyncResult(errors=failures, drift=len(missing))

    remaining_drift = 0
    for spec, _ in missing:
        try:
            base_sha = _fetch_hf_main_sha(spec)
        except (http.client.HTTPException, OSError, ValueError) as exc:
            report.add(
                Platform.HUGGING_FACE,
                Status.ERROR,
                f"cannot read main SHA for {spec.repo_type}:{spec.repo_id}: {exc}",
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
                report.add(
                    Platform.HUGGING_FACE,
                    Status.ERROR,
                    f"cannot fetch pinned README for {spec.repo_type}:{spec.repo_id}: {exc}",
                )
                failures += 1
                remaining_drift += 1
                continue
        except (http.client.HTTPException, OSError, ValueError) as exc:
            report.add(
                Platform.HUGGING_FACE,
                Status.ERROR,
                f"cannot fetch pinned README for {spec.repo_type}:{spec.repo_id}: {exc}",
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
                report.add(
                    Platform.HUGGING_FACE,
                    Status.OK,
                    f"{spec.repo_type}:{spec.repo_id} already links to kleinbem.dev",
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
            report.add(
                Platform.HUGGING_FACE,
                Status.UPDATED,
                f"{spec.repo_type}:{spec.repo_id}",
            )
        except (http.client.HTTPException, OSError, ValueError) as exc:
            report.add(
                Platform.HUGGING_FACE,
                Status.ERROR,
                f"cannot commit {spec.repo_type}:{spec.repo_id}: {exc} "
                "(check HF_CARDS_TOKEN repo-write permission)",
            )
            failures += 1
            remaining_drift += 1

    return SyncResult(errors=failures, drift=remaining_drift)
