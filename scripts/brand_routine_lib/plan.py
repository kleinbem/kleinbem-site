"""Decisions of the weekly brand routine. Pure: no network, files or clock."""

from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Final

from sync_profiles_lib.models import BlogPostMeta

LAUNCH_WINDOW: Final = timedelta(days=21)
MAX_SUBJECTS: Final = 3
MAX_REPORT_AGE: Final = timedelta(days=8)
_MAX_SOURCES: Final = 12
_MAX_DIGEST_SUBJECTS: Final = 8

BLOG_CHANNELS: Final = ("x", "linkedin", "substack", "discord")
RELEASE_CHANNELS: Final = ("x", "discord")

_URL = re.compile(r"https?://[^\s<>()\[\]\"'`]+")
# Sites turn these into links without a scheme. Only common endings, so that
# file names (plan.py, llama.cpp) stay text.
_BARE_LINK = re.compile(
    r"\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|ai|co|app|ie)\b(?:/[^\s<>()\[\]\"'`]*)?",
    re.IGNORECASE,
)
_GAP = re.compile(r"\[GAP\b[^\]]*\]")
_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
_OWN_HOSTED = re.compile(
    r"https://(?:github\.com|huggingface\.co(?:/datasets|/spaces)?)"
    r"/(?:kleinbem|kleinbem-dev|Mesh-LLM)/",
    re.IGNORECASE,
)
_FEATURE_TAG = re.compile(r"v?\d+\.\d+(?:\.0)?")


@dataclass(frozen=True, slots=True)
class Release:
    """A published GitHub release with the text that describes it."""

    repo: str
    tag: str
    published: date
    notes: str
    prerelease: bool = False


@dataclass(frozen=True, slots=True)
class Subject:
    """Something worth a launch post, with everything a writer may use."""

    origin: str
    title: str
    channels: tuple[str, ...]
    facts: str
    sources: tuple[str, ...]
    # Links a post may contain; the sources prove the claims to the owner.
    links: tuple[str, ...]


def _clean_url(url: str) -> str:
    return url.rstrip(".,;:!?*_")


def _link_key(link: str) -> str:
    """Return what a link points at, however it is written."""
    bare = re.sub(r"^(?:https?://)?(?:www\.)?", "", _clean_url(link))
    return bare.rstrip("/").lower()


def own_links(text: str) -> tuple[str, ...]:
    """Return the links in `text` to our own repos, datasets and spaces."""
    found = (_clean_url(url) for url in _URL.findall(text))
    unique = dict.fromkeys(url for url in found if _OWN_HOSTED.match(url))
    return tuple(unique)[:_MAX_SOURCES]


def blog_subject(post: BlogPostMeta, *, site_promotion: bool) -> Subject:
    """Describe a blog post as a launch subject."""
    links = own_links(post.body_markdown)
    return Subject(
        origin=f"blog:{post.slug}",
        title=post.title,
        channels=BLOG_CHANNELS,
        facts=f"# {post.title}\n\n{post.description}\n\n{post.body_markdown}",
        sources=(post.canonical_url, *links),
        links=(post.canonical_url, *links) if site_promotion else links,
    )


def release_subject(release: Release, readme: str) -> Subject:
    """Describe a release as a launch subject; the README gives the context."""
    repo_url = f"https://github.com/{release.repo}"
    links = (repo_url, f"{repo_url}/releases/tag/{release.tag}")
    name = release.repo.rsplit("/", maxsplit=1)[-1]
    return Subject(
        origin=f"release:{release.repo}@{release.tag}",
        title=f"{name} {release.tag}",
        channels=RELEASE_CHANNELS,
        facts=(
            f"# {name} {release.tag}\n\n## Release notes\n\n{release.notes}\n\n"
            f"## README, for context only: it is not what is new\n\n{readme}"
        ),
        sources=links,
        links=links,
    )


def _in_window(day: date | None, today: date) -> bool:
    return day is not None and timedelta(0) <= today - day <= LAUNCH_WINDOW


def recent_posts(posts: Iterable[BlogPostMeta], today: date) -> list[BlogPostMeta]:
    """Return the posts young enough for a launch post."""
    return [post for post in posts if _in_window(post.published, today)]


def launch_release(releases: Iterable[Release], today: date) -> Release | None:
    """Return a repo's newest recent feature release; patch releases are not news."""
    candidates = [
        release
        for release in releases
        if not release.prerelease
        and _FEATURE_TAG.fullmatch(release.tag)
        and _in_window(release.published, today)
    ]
    return max(candidates, key=lambda release: release.published, default=None)


def open_channels(
    subject: Subject, filed: Collection[tuple[str, str]]
) -> tuple[str, ...]:
    """Return the channels with no draft yet for this subject, decided ones included."""
    return tuple(
        channel
        for channel in subject.channels
        if (subject.origin, channel) not in filed
    )


def _numbers(text: str) -> set[str]:
    return {number.replace(",", "") for number in _NUMBER.findall(text)}


def unsupported_claims(body: str, subject: Subject) -> list[str]:
    """Return the numbers and links in `body` that the subject does not back.

    This only proves that a number appears in the source text, not that it is
    used for the right thing: that stays with the owner.
    """
    text = _GAP.sub(" ", body)
    prose = _URL.sub(" ", text)
    links = [*_URL.findall(text), *_BARE_LINK.findall(prose)]
    allowed = {_link_key(link) for link in subject.links}
    bad_links = [_clean_url(link) for link in links if _link_key(link) not in allowed]
    prose = _BARE_LINK.sub(" ", prose)
    facts = _numbers(f"{subject.title} {subject.facts}")
    bad_numbers = sorted(_numbers(prose) - facts)
    return [*dict.fromkeys(bad_links), *bad_numbers]


def with_gap(body: str, claims: Sequence[str]) -> str:
    """Mark claims nobody could back, which keeps the draft from being approved."""
    if not claims:
        return body
    # A bracket inside the marker would end it early.
    listed = re.sub(r"[\[\]\n]", " ", ", ".join(claims))
    return f"{body}\n\n[GAP: not in the sources, check or remove: {listed}]"


def report_is_old(generated_at: str | None, now: datetime) -> bool:
    """Tell whether the last profile check is missing or too old to rely on."""
    if generated_at is None:
        return True
    generated = datetime.fromisoformat(generated_at)
    if generated.tzinfo is None:
        generated = generated.replace(tzinfo=UTC)
    return now - generated > MAX_REPORT_AGE


@dataclass(frozen=True, slots=True)
class Digest:
    """The one message of a run. Empty when nothing needs the owner."""

    items: tuple[str, ...]
    problems: tuple[str, ...]

    @property
    def title(self) -> str:
        count = len(self.items)
        if not count:
            return "Brand: the weekly run had problems"
        return f"Brand: {count} {'thing needs' if count == 1 else 'things need'} you"

    @property
    def text(self) -> str:
        lines = [f"{number}. {item}" for number, item in enumerate(self.items, 1)]
        if self.problems:
            lines += ["", "Problems:", *(f"- {problem}" for problem in self.problems)]
        return "\n".join(lines).strip()

    def __bool__(self) -> bool:
        return bool(self.items or self.problems)


def build_digest(
    *,
    queue: Sequence[Mapping[str, object]],
    channel_labels: Mapping[str, str],
    stale_copy: Sequence[str],
    drifting: Sequence[str],
    cv_note: str | None,
    problems: Sequence[str],
) -> Digest:
    """Collect what needs the owner; drafts carry the ids the Studio shows."""
    # One line per subject: its drafts are read together.
    by_subject: dict[tuple[str, str], list[str]] = {}
    for draft in queue:
        todo = "post" if draft["status"] == "approved" else "review"
        channel = str(draft["channel"])
        by_subject.setdefault((todo, str(draft["title"])), []).append(
            f"#{draft['id']} {channel_labels.get(channel, channel)}"
        )
    items = [
        f"{todo} {', '.join(drafts)}: {title[:80]}"
        for (todo, title), drafts in by_subject.items()
    ]
    if len(items) > _MAX_DIGEST_SUBJECTS:
        rest = len(items) - _MAX_DIGEST_SUBJECTS
        items[_MAX_DIGEST_SUBJECTS:] = [f"{rest} more subjects in the queue"]
    if stale_copy:
        items.append(f"paste again, the copy changed: {', '.join(stale_copy)}")
    if drifting:
        items.append(f"profile drift: {', '.join(drifting)}")
    if cv_note:
        items.append(cv_note)
    return Digest(tuple(items), tuple(problems))
