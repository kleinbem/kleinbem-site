"""Constants, dataclasses, and errors for profile & blog syndication."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from typing import Final, Literal

SITE_URL: Final[str] = "https://www.kleinbem.dev"
BLOG_LAYERSTREAM: Final[str] = f"{SITE_URL}/blog/layerstream-orin-nano-benchmarks"
BLOG_DISTILL: Final[str] = f"{SITE_URL}/blog/mesh-distill-plugin-orin-nano"
GITHUB_HOST: Final[str] = "github.com"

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


class Platform(StrEnum):
    """An external place the pass checks.

    The value is the log tag and report id. Except for README it is the
    platform's id in src/lib/data/brand.ts.
    """

    GITHUB = "github"
    HUGGING_FACE = "huggingface"
    README = "readme"
    DEVTO = "devto"
    NIXOS_DISCOURSE = "nixos-discourse"


class Status(StrEnum):
    """Outcome of one check, mildest first: a platform reports its worst one."""

    SKIPPED = "skipped"
    OK = "ok"
    UPDATED = "updated"
    MANUAL = "manual"
    DRIFT = "drift"
    ERROR = "error"


# The verdict of a whole pass; the exit code follows it.
type Overall = Literal["clean", "drift", "error"]


@dataclass(frozen=True, slots=True)
class Finding:
    """One line of the pass: what was found where."""

    platform: Platform
    status: Status
    message: str


@dataclass(frozen=True, slots=True)
class SsotProfile:
    """Canonical profile metadata loaded from src/lib/data/{site,links,brand}.ts."""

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
    published: date | None = None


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
