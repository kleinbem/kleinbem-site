"""Constants and typed data models for CV generation."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Final

DEFAULT_PRIVATE_CONFIG: Final[Path] = (
    Path.home() / ".config" / "kleinbem" / "private_contact.json"
)
DEFAULT_GDRIVE_DIR: Final[Path] = (
    Path.home() / "GoogleDrive" / "JobSearch" / "_work" / "Resume_CV" / "2026"
)

SKILL_GROUPS: Final[tuple[tuple[str, str], ...]] = (
    (
        "Systems & Local AI",
        (
            "Rust, C++ / FFI (llama.cpp, PyO3, napi-rs), Python, CUDA (sm_87), "
            "Vulkan, Metal, GGUF, MCP / ACP, PyTorch"
        ),
    ),
    (
        "Cloud & Infrastructure",
        (
            "Nix / NixOS, Linux, AWS, Azure, GCP, OpenTofu / Terraform, "
            "Docker / systemd-nspawn, Azure DevOps, CI/CD, SOPS / age, Jujutsu / Git"
        ),
    ),
    (
        "Web & Security",
        (
            "TypeScript, SvelteKit, React.js, Node.js, SQL / SQLite, "
            "Datadog / Synthetics, Veracode SAST / SCA, Tanium / MDE"
        ),
    ),
)

PROOF_ITEMS: Final[tuple[tuple[str, str, str], ...]] = (
    (
        "layerstream-plugin",
        "https://github.com/kleinbem/layerstream-plugin",
        "Unlocking 8 GB GPUs for 14B\u201332B & 30B MoE GGUFs (CUDA/Vulkan/Metal, 0 MB idle VRAM, J/tok telemetry)",
    ),
    (
        "mesh-distill-plugin",
        "https://github.com/kleinbem/mesh-distill-plugin",
        "Idle-GPU post-training & MoA distillation in Rust (SQLite/jq execution verifier, instant VRAM preemption)",
    ),
    (
        "Jetson Orin Nano Deep Dives",
        "https://www.kleinbem.dev/blog",
        "Bare-metal J/tok electricity-cost & idle-GPU post-training write-ups and HF Spaces",
    ),
    (
        "Mesh-LLM & Nixpkgs",
        "https://github.com/Mesh-LLM/mesh-llm",
        "Mesh-LLM maintainer (AAIF) & Nixpkgs package maintainer",
    ),
    (
        "NixOS Fleet & Benchmarks",
        "https://github.com/kleinbem-dev",
        "hf-bench, asr-to-tool-bench, nix-gantry, nix-detour, nix-surveyor, cadre & revue",
    ),
)


@dataclass(frozen=True, slots=True)
class PrivateContact:
    """Optional private contact overlay read from ~/.config/kleinbem/private_contact.json."""

    location: str
    phone: str
    references: str


@dataclass(frozen=True, slots=True)
class CvBundle:
    """Typed snapshot of public SSOT data loaded from kleinbem-site."""

    name: str
    role: str
    bio: str
    email: str
    header_links: tuple[tuple[str, str], ...]
    experience: tuple[dict[str, object], ...]
    education: tuple[dict[str, object], ...]
    certifications: tuple[dict[str, object], ...]
    languages: tuple[str, ...]
