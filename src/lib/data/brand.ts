// Profile copy per external platform. Read by scripts/sync_profiles.py (GitHub
// bio and company) and meant to be pasted by hand everywhere else. Keep it
// evergreen: no counts that change from week to week.
import { links } from "./links.ts";
import { SITE_ORIGIN, site } from "./site.ts";

export type BrandField = {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  // The platform's own limit, where it has one.
  readonly maxLength?: number;
};

export type BrandPlatform = {
  readonly id: string;
  readonly name: string;
  // Where others see the profile, when it has a public page.
  readonly profileUrl?: string;
  // Where the profile is edited.
  readonly editUrl: string;
  // "api": sync_profiles.py writes it. "manual": someone pastes it.
  readonly sync: "api" | "manual";
  readonly fields: readonly BrandField[];
  // Settings that are not a text to paste.
  readonly steps?: readonly string[];
};

const website: BrandField = { id: "website", label: "Website", text: SITE_ORIGIN };

// The public address of a profile is whatever /links shows for it.
function publicLink(label: string): string {
  const entry = links.find((link) => link.label === label);
  if (!entry) throw new Error(`No link labelled ${label} in links.ts`);
  return entry.url;
}

const shortBio =
  "Systems & AI infrastructure engineer: open-weight LLM inference & post-training on constrained/idle GPUs, Linux platforms. Mesh-LLM & Nixpkgs maintainer.";

const unifiedBio = `${site.role} unlocking constrained and idle hardware for open-weight LLM inference (layerstream-plugin), idle-GPU post-training (mesh-distill-plugin), reproducible J/tok energy & quality benchmarks (hf-bench), and automated Linux/NixOS platforms (nix-gantry, nix-surveyor). Mesh-LLM and Nixpkgs maintainer, backed by 20+ years of international enterprise architecture across 6 countries in Europe and Asia.`;

const linkedinAbout = `Principal Systems and AI Infrastructure Engineer with 20+ years delivering international enterprise architecture, multi-cloud platforms, and mission-critical systems across 6 countries in Europe and Asia — Austria, Switzerland, Germany, Portugal (Lisbon), the Philippines (including 6 months on-site in Manila building up and training a 120-person engineering team), and Ireland.

Today at KLEINBEM, I unlock constrained and idle hardware for open-weight AI inference, idle-GPU post-training, reproducible energy and quality benchmarks, and automated Linux/NixOS infrastructure:

• Open-Weight Inference & Idle-GPU Post-Training: Author of layerstream-plugin (out-of-core GGUF streaming on stock llama.cpp across CUDA, Vulkan, and Metal — unlocking 8 GB GPUs for 14B–32B dense and 30B MoE models with 0 MiB swap, 0 MB idle VRAM, and J/tok electricity-cost telemetry) and mesh-distill-plugin (pure-Rust idle-GPU post-training and Mixture-of-Agents distillation plugin with instant SIGKILL VRAM preemption and deterministic SQLite/jq execution grading).
• Upstream Open Source: Mesh-LLM maintainer and Skippy contributor (AAIF Sandbox), Nixpkgs package maintainer (maintainers.kleinbem), and upstream llama.cpp contributor.
• Reproducible Evaluation & Platform Automation: Author of hf-bench, asr-to-tool-bench, mesh-dev-plugin, meet-cue, and declarative NixOS fleet tooling (nix-gantry, nix-detour, nix-surveyor, cadre, revue).

Open to open-source AI grants, advisory, and hands-on principal systems/AI infrastructure engagements.

Site & Blog: ${SITE_ORIGIN}
GitHub: https://github.com/kleinbem
Hugging Face: https://huggingface.co/kleinbem
YouTube: https://www.youtube.com/@kleinbem-dev`;

const youtubeDescription = `Hands-on systems engineering demos, bare-metal benchmarks, and deep dives into open-weight LLM inference on constrained GPUs, idle-GPU post-training, Mesh-LLM, and automated Linux/NixOS infrastructure.

No hype — real hardware measurements (Jetson Orin Nano, J/tok power telemetry, Linux/CUDA/Vulkan), reproducible open-source code, and honest engineering trade-offs.

Site & Blog: ${SITE_ORIGIN}
Code: https://github.com/kleinbem
Benchmarks & Models: https://huggingface.co/kleinbem
X: https://x.com/kleinbem`;

export const brandPlatforms: readonly BrandPlatform[] = [
  {
    id: "github",
    name: "GitHub",
    profileUrl: publicLink("GitHub"),
    editUrl: "https://github.com/settings/profile",
    sync: "api",
    fields: [
      { id: "bio", label: "Bio", text: shortBio, maxLength: 160 },
      { id: "company", label: "Company", text: "@kleinbem-dev" },
    ],
    steps: [
      "Pinned repos: layerstream-plugin, mesh-distill-plugin, hf-bench, asr-to-tool-bench, mesh-dev-plugin, meet-cue.",
    ],
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    profileUrl: publicLink("Hugging Face"),
    editUrl: "https://huggingface.co/settings/profile",
    sync: "manual",
    fields: [
      {
        id: "bio",
        label: "AI & ML interests",
        text: `${site.role} unlocking constrained and idle GPUs for open-weight LLM inference (layerstream-plugin), idle-GPU post-training (mesh-distill-plugin), and reproducible J/tok energy & quality benchmarks (hf-bench, asr-to-tool-bench). Mesh-LLM & Nixpkgs maintainer. Code & write-ups: https://github.com/kleinbem · ${SITE_ORIGIN}/blog`,
      },
      { ...website, label: "Homepage" },
    ],
    steps: ["GitHub username: kleinbem. X username: kleinbem."],
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    profileUrl: publicLink("LinkedIn"),
    editUrl: "https://www.linkedin.com/in/martin-kleinberger",
    sync: "manual",
    fields: [
      {
        id: "headline",
        label: "Headline",
        text: `${site.role} | Open-Weight LLM Runtimes, Distributed Systems & Multi-Cloud Architecture`,
        maxLength: 220,
      },
      { id: "about", label: "About", text: linkedinAbout, maxLength: 2600 },
      website,
    ],
    steps: ["Role descriptions come from /experience: paste each role's summary and highlights."],
  },
  {
    id: "indeed",
    name: "Indeed",
    editUrl: "https://profile.indeed.com",
    sync: "manual",
    fields: [],
    steps: ["Upload Martin_Kleinberger_CV_2026_ATS.docx from the Google Drive CV folder."],
  },
  {
    id: "xing",
    name: "Xing",
    profileUrl: publicLink("Xing"),
    editUrl: "https://www.xing.com/profile/Martin_Kleinberger",
    sync: "manual",
    fields: [{ id: "bio", label: "About me", text: unifiedBio }, website],
  },
  {
    id: "x",
    name: "X",
    profileUrl: publicLink("X / Twitter"),
    editUrl: "https://x.com/settings/profile",
    sync: "manual",
    fields: [
      {
        id: "bio",
        label: "Bio",
        text: `${site.role}. Open-weight LLM inference & post-training on idle/edge GPUs. Mesh-LLM & Nixpkgs maintainer. https://kleinbem.dev`,
        maxLength: 160,
      },
      website,
    ],
  },
  {
    id: "youtube",
    name: "YouTube",
    profileUrl: publicLink("YouTube"),
    editUrl: "https://studio.youtube.com",
    sync: "manual",
    fields: [{ id: "description", label: "Channel description", text: youtubeDescription, maxLength: 1000 }],
  },
  {
    id: "substack",
    name: "Substack",
    profileUrl: publicLink("Substack"),
    editUrl: "https://kleinbem.substack.com/publish/settings",
    sync: "manual",
    fields: [
      {
        id: "description",
        label: "Publication description",
        text: "Systems engineering deep dives on open-weight LLM inference on constrained hardware, idle-GPU post-training, real J/tok electricity-cost benchmarks, and automated Linux/NixOS infrastructure. By Martin Kleinberger (kleinbem.dev).",
      },
    ],
  },
  {
    id: "devto",
    name: "DEV Community",
    profileUrl: publicLink("DEV Community"),
    editUrl: "https://dev.to/settings",
    sync: "manual",
    fields: [{ id: "bio", label: "Bio", text: unifiedBio }, { ...website, label: "Website URL" }],
  },
  {
    id: "nixos-discourse",
    name: "NixOS Discourse",
    profileUrl: publicLink("NixOS Discourse"),
    editUrl: "https://discourse.nixos.org/u/kleinbem/preferences/profile",
    sync: "manual",
    fields: [{ id: "bio", label: "About me", text: unifiedBio }, website],
    steps: ['Preferences → Interface: "Hide my public profile" stays unchecked.'],
  },
  {
    id: "google-developer",
    name: "Google Developer Profile",
    profileUrl: publicLink("Google Developer"),
    editUrl: "https://developers.google.com/profile/u/kleinbem",
    sync: "manual",
    fields: [{ id: "bio", label: "Bio", text: unifiedBio }, website],
  },
  {
    id: "docker-hub",
    name: "Docker Hub",
    profileUrl: publicLink("Docker Hub"),
    editUrl: "https://hub.docker.com/settings/general",
    sync: "manual",
    fields: [{ id: "bio", label: "Bio", text: unifiedBio }, website],
  },
  {
    id: "gravatar",
    name: "Gravatar",
    editUrl: "https://gravatar.com/profile",
    sync: "manual",
    fields: [{ id: "bio", label: "About", text: unifiedBio }, website],
  },
];

// Throws on an unknown id, so a rename cannot leave a consumer with empty copy.
export function brandField(platformId: string, fieldId: string): string {
  const field = brandPlatforms
    .find((platform) => platform.id === platformId)
    ?.fields.find((candidate) => candidate.id === fieldId);
  if (!field) throw new Error(`No brand field ${platformId}/${fieldId}`);
  return field.text;
}
