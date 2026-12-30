#!/usr/bin/env python3
"""Weekly brand routine: launch drafts, profile drift, CV, one digest.

Reads Brand Studio (https://www.kleinbem.dev/studio) and does only what its
settings switch on. It files drafts; it cannot approve or post one.

  file-drafts  launch drafts for new blog posts and feature releases
  drift-check  a read-only profile check when the stored one is missing or old
  cv-rebuild   rebuild the CV and copy it to Google Drive when the SSOT changed

Whatever needs the owner goes out as one numbered ntfy message. Exits 1 when a
step failed; the other steps still run.

Usage:
  python3 scripts/brand_routine.py --token-file FILE [--ntfy-topic-file FILE]
  python3 scripts/brand_routine.py --token-file FILE --dry-run  # write nothing
"""

from __future__ import annotations

import argparse
import http.client
import json
import subprocess
import sys
import tempfile
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Final, Protocol

from brand_routine_lib import cv
from brand_routine_lib.http import post_json
from brand_routine_lib.plan import (
    MAX_SUBJECTS,
    Digest,
    Release,
    Subject,
    blog_subject,
    build_digest,
    launch_release,
    open_channels,
    recent_posts,
    release_subject,
    report_is_old,
    unsupported_claims,
    with_gap,
)
from brand_routine_lib.studio import Studio, StudioError
from brand_routine_lib.writer import ClaudeWriter, Posts, WriterError
from build_cv_lib.models import DEFAULT_GDRIVE_DIR, DEFAULT_PRIVATE_CONFIG
from sync_profiles_lib.http import _fetch_https_text, _fetch_json
from sync_profiles_lib.ssot import load_published_posts

REPO_ROOT: Final = Path(__file__).resolve().parent.parent
STUDIO_URL: Final = "https://www.kleinbem.dev"
NTFY_URL: Final = "https://ntfy.kleinbem.dev"
# Repos whose feature releases are worth telling people about.
WATCHED_REPOS: Final = (
    "kleinbem/layerstream-plugin",
    "kleinbem/mesh-distill-plugin",
    "kleinbem/mesh-dev-plugin",
    "kleinbem-dev/nix-gantry",
    "kleinbem-dev/nix-detour",
)
_MAX_README: Final = 15_000
# What a failing network or service raises, or an answer of another shape
# (KeyError, TypeError).
_EXPECTED: Final = (
    http.client.HTTPException,
    OSError,
    ValueError,
    KeyError,
    TypeError,
    StudioError,
    WriterError,
    cv.CvError,
    subprocess.SubprocessError,
)


class Writer(Protocol):
    """Writes the posts for a subject."""

    def write(
        self,
        subject: Subject,
        channels: Sequence[str],
        corrections: Mapping[str, tuple[str, Sequence[str]]] | None = None,
    ) -> Posts: ...


@dataclass(slots=True)
class Problems:
    """Failures of a run, collected so one broken step does not stop the rest."""

    messages: list[str] = field(default_factory=list)

    def attempt[T](self, step: str, action: Callable[[], T]) -> T | None:
        """Run `action`; on an expected failure note it and return None."""
        try:
            return action()
        except _EXPECTED as exc:
            self.messages.append(f"{step}: {str(exc)[:200] or type(exc).__name__}")
            return None


def fetch_releases(repo: str) -> list[Release]:
    """Return the published releases of a public GitHub repo, newest first."""
    raw = _fetch_json(f"https://api.github.com/repos/{repo}/releases?per_page=30")
    if not isinstance(raw, list):
        raise TypeError(f"unexpected releases answer for {repo}")
    return [
        Release(
            repo=repo,
            tag=str(item["tag_name"]),
            published=datetime.fromisoformat(item["published_at"]).date(),
            notes=str(item.get("body") or ""),
            prerelease=bool(item.get("prerelease")),
        )
        for item in raw
        if isinstance(item, dict) and item.get("published_at")
    ]


def fetch_readme(release: Release) -> str:
    """Return the start of the README as it was at the release."""
    url = f"https://raw.githubusercontent.com/{release.repo}/{release.tag}/README.md"
    return _fetch_https_text(url)[:_MAX_README]


def find_subjects(
    today: date, *, site_promotion: bool, problems: Problems
) -> list[Subject]:
    """Return what is new enough for a launch post: blog posts first."""
    subjects = [
        blog_subject(post, site_promotion=site_promotion)
        for post in recent_posts(load_published_posts(REPO_ROOT), today)
    ]
    for repo in WATCHED_REPOS:
        releases = problems.attempt(
            f"releases of {repo}", lambda repo=repo: fetch_releases(repo)
        )
        release = launch_release(releases or [], today)
        if release is None:
            continue
        readme = problems.attempt(
            f"README of {repo}", lambda release=release: fetch_readme(release)
        )
        subjects.append(release_subject(release, readme or ""))
    return subjects


def _lint_errors(filed: Mapping[str, object]) -> list[str]:
    """Return the lint errors a rewrite can fix; an open [GAP] is the owner's."""
    issues = filed.get("issues")
    return [
        str(issue["message"])
        for issue in (issues if isinstance(issues, list) else [])
        if issue["severity"] == "error" and issue["code"] != "gap"
    ]


def draft_subject(
    studio: Studio, writer: Writer, subject: Subject, channels: Sequence[str]
) -> bool:
    """Write and file the drafts for one subject; False if it is not worth any.

    A draft is filed first and corrected once, so what the Studio's lint says
    counts and a failed correction still leaves a draft (with a [GAP] marker).
    """
    posts = writer.write(subject, channels)
    if posts.skip_reason is not None:
        print(f"{subject.origin}: skipped, {posts.skip_reason}")
        return False

    drafts: dict[str, dict[str, object]] = {}
    corrections: dict[str, tuple[str, list[str]]] = {}
    for channel, body in posts.bodies.items():
        claims = unsupported_claims(body, subject)
        filed = studio.call(
            "studio_file_draft",
            channel=channel,
            title=subject.title[:200],
            body=with_gap(body, claims),
            sources=list(subject.sources),
            origin=subject.origin,
        )
        # Someone filed it in between: that draft is not ours to correct.
        if not filed["created"]:
            continue
        draft = filed["draft"]
        if not isinstance(draft, dict):
            raise StudioError("studio_file_draft: unexpected answer")
        drafts[channel] = draft
        found = [
            *(f"not in the facts or not an allowed link: {claim}" for claim in claims),
            *_lint_errors(filed),
        ]
        if found:
            corrections[channel] = (body, found)

    if corrections:
        fixed = writer.write(subject, tuple(corrections), corrections)
        if fixed.skip_reason is not None:
            raise WriterError(f"no correction: {fixed.skip_reason}")
        for channel, body in fixed.bodies.items():
            studio.call(
                "studio_update_draft",
                id=drafts[channel]["id"],
                revision=drafts[channel]["revision"],
                channel=channel,
                title=subject.title[:200],
                body=with_gap(body, unsupported_claims(body, subject)),
                sources=list(subject.sources),
            )
    print(f"{subject.origin}: filed {', '.join(drafts) or 'nothing'}")
    return True


def filed_drafts(studio: Studio) -> set[tuple[str, str]]:
    """Return origin and channel of every draft, whatever was decided on it."""
    drafts = studio.call("studio_list_drafts")["drafts"]
    return {(draft["origin"], draft["channel"]) for draft in drafts}  # type: ignore[attr-defined]


def check_profiles(studio: Studio) -> None:
    """Run the read-only profile check and store its result in the Studio."""
    with tempfile.TemporaryDirectory(prefix="brand-sync-") as tmp:
        report = Path(tmp) / "report.json"
        done = subprocess.run(
            [
                sys.executable,
                str(REPO_ROOT / "scripts" / "sync_profiles.py"),
                "--json-report",
                str(report),
            ],
            # A platform error is in the report; only a missing report is not.
            check=False,
            capture_output=True,
            text=True,
            timeout=600,
        )
        if not report.is_file():
            detail = (done.stderr or done.stdout).strip()[-200:]
            raise OSError(f"sync_profiles.py exited {done.returncode}: {detail}")
        studio.send_report(json.loads(report.read_text(encoding="utf-8")))


def file_launch_drafts(
    studio: Studio,
    writer: Writer,
    today: date,
    *,
    site_promotion: bool,
    dry_run: bool,
    problems: Problems,
) -> None:
    """File drafts for up to MAX_SUBJECTS new subjects.

    Skipped and failed subjects do not count, so they cannot keep a later one
    from its turn until it is too old.
    """
    filed = filed_drafts(studio)
    subjects = find_subjects(today, site_promotion=site_promotion, problems=problems)
    done = 0
    for subject in subjects:
        channels = open_channels(subject, filed)
        if not channels or done == MAX_SUBJECTS:
            continue
        print(f"{subject.origin}: to write for {', '.join(channels)}")
        if dry_run or problems.attempt(
            subject.origin,
            lambda subject=subject, channels=channels: draft_subject(
                studio, writer, subject, channels
            ),
        ):
            done += 1


def rebuild_cv(studio: Studio, ssot_hash: str) -> str:
    """Rebuild the CV, record it, and return the line for the digest."""
    pages = cv.rebuild(REPO_ROOT, DEFAULT_PRIVATE_CONFIG, DEFAULT_GDRIVE_DIR)
    studio.call("studio_report_cv_build", ssot_hash=ssot_hash, pages=pages)
    return f"look over the CV: rebuilt on Google Drive, {pages} pages"


def _sync_age(status: Mapping[str, object]) -> str | None:
    match status:
        case {"sync": {"report": {"generatedAt": str(generated_at)}}}:
            return generated_at
        case _:
            return None


def digest_of(
    status: Mapping[str, object], *, cv_note: str | None, problems: Problems
) -> Digest:
    """Build the digest from a fresh `studio_status`."""
    match status:
        case {
            "drafts": {"queue": list(queue)},
            "checklist": list(checklist),
            "channels": dict(channels),
        }:
            pass
        case _:
            raise StudioError("studio_status: unexpected answer")
    platforms = []
    match status:
        case {"sync": {"report": {"platforms": list(platforms)}}}:
            pass
    return build_digest(
        queue=queue,
        channel_labels={name: entry["label"] for name, entry in channels.items()},
        stale_copy=[entry["name"] for entry in checklist if entry["state"] == "stale"],
        drifting=[
            f"{entry['id']} ({entry['status']})"
            for entry in platforms
            if entry["status"] in ("drift", "error")
        ],
        cv_note=cv_note,
        problems=problems.messages,
    )


def run(
    studio: Studio,
    writer: Writer,
    *,
    now: datetime,
    dry_run: bool,
    problems: Problems,
) -> Digest:
    """Do what the Studio's settings allow and return the digest."""
    status = studio.call("studio_status")
    match status:
        case {
            "settings": {
                "autoActions": list(allowed),
                "sitePromotion": bool(site_promotion),
            },
            "cv": {"stale": bool(cv_stale), "ssotHash": str(ssot_hash)},
        }:
            pass
        case _:
            raise StudioError("studio_status: unexpected answer")

    if "drift-check" in allowed and report_is_old(_sync_age(status), now):
        print("profiles: the stored check is missing or old")
        if not dry_run:
            problems.attempt("profile check", lambda: check_profiles(studio))

    if "file-drafts" in allowed:
        problems.attempt(
            "launch drafts",
            lambda: file_launch_drafts(
                studio,
                writer,
                now.date(),
                site_promotion=site_promotion,
                dry_run=dry_run,
                problems=problems,
            ),
        )

    cv_note: str | None = None
    if cv_stale and "cv-rebuild" in allowed and not dry_run:
        cv_note = problems.attempt("CV", lambda: rebuild_cv(studio, ssot_hash))
    elif cv_stale:
        cv_note = "the CV may be older than the site: rebuild it"

    return digest_of(studio.call("studio_status"), cv_note=cv_note, problems=problems)


def push(digest: Digest, *, topic: str, token: str | None, click: str) -> None:
    """Send the digest to ntfy."""
    post_json(
        NTFY_URL,
        {
            "topic": topic,
            "title": digest.title,
            "message": digest.text,
            "click": click,
            "tags": ["loudspeaker" if digest.items else "warning"],
        },
        token=token,
    )


def _secret(path: Path | None) -> str | None:
    """Return the content of a secret file, or None if there is none."""
    if path is None or not path.is_file():
        return None
    return path.read_text(encoding="utf-8").strip() or None


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--studio-url", default=STUDIO_URL)
    parser.add_argument("--token-file", type=Path, required=True)
    parser.add_argument("--ntfy-topic-file", type=Path)
    parser.add_argument("--ntfy-token-file", type=Path)
    parser.add_argument("--model", default="opus", help="Claude model that writes.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Only print what the run would do and the digest.",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """Entry point."""
    args = parse_args(argv)
    token = _secret(args.token_file)
    if token is None:
        print(f"no Studio token in {args.token_file}", file=sys.stderr)
        return 1
    studio = Studio(args.studio_url.rstrip("/"), token)
    problems = Problems()
    digest = problems.attempt(
        "Brand Studio",
        lambda: run(
            studio,
            ClaudeWriter(args.model),
            now=datetime.now(UTC),
            dry_run=args.dry_run,
            problems=problems,
        ),
    ) or Digest((), tuple(problems.messages))

    print(f"\n{digest.title}\n{digest.text}" if digest else "nothing needs the owner")
    topic = _secret(args.ntfy_topic_file)
    if args.ntfy_topic_file is not None and topic is None:
        problems.messages.append(f"ntfy: no topic in {args.ntfy_topic_file}")
        print(problems.messages[-1], file=sys.stderr)
    if digest and topic and not args.dry_run:
        problems.attempt(
            "ntfy",
            lambda: push(
                digest,
                topic=topic,
                token=_secret(args.ntfy_token_file),
                click=f"{studio.base_url}/studio",
            ),
        )
    return 1 if problems.messages else 0


if __name__ == "__main__":
    raise SystemExit(main())
