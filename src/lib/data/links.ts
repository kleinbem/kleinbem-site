// Edit these to point at your real profiles.
export type LinkEntry = {
  label: string;
  url: string;
  category: "Professional" | "Code" | "Writing" | "Social";
  hint?: string;
};

export const links: LinkEntry[] = [
  { label: "GitHub", url: "https://github.com/kleinbem", category: "Code", hint: "Personal repos, Mesh-LLM, llama.cpp & NixOS work" },
  { label: "GitHub Org", url: "https://github.com/kleinbem-dev", category: "Code", hint: "Standalone tools: cadre, revue, nix-gantry, nix-detour, nix-surveyor" },
  { label: "GitLab", url: "https://gitlab.com/kleinbem", category: "Code", hint: "GitLab profile" },
  { label: "Hugging Face", url: "https://huggingface.co/kleinbem", category: "Code", hint: "Edge GGUFs, benchmark datasets & Spaces" },
  { label: "Google Developer", url: "https://g.dev/kleinbem", category: "Code", hint: "Google Developer Profile" },
  { label: "crates.io", url: "https://crates.io/users/kleinbem", category: "Code", hint: "Rust packages" },
  { label: "Docker Hub", url: "https://hub.docker.com/u/kleinbem", category: "Code", hint: "Container images" },
  { label: "Email", url: "mailto:martin.kleinberger@kleinbem.dev", category: "Professional", hint: "Direct contact" },
  { label: "Resume / CV", url: "/experience", category: "Professional", hint: "Role history, education & credentials" },
  { label: "LinkedIn", url: "https://www.linkedin.com/in/martin-kleinberger", category: "Professional", hint: "Career background" },
  { label: "Xing", url: "https://www.xing.com/profile/Martin_Kleinberger", category: "Professional", hint: "DACH professional network" },
  { label: "Substack", url: "https://kleinbem.substack.com", category: "Writing", hint: "Newsletter — notes & long-form writing" },
  { label: "DEV Community", url: "https://dev.to/kleinbem", category: "Writing", hint: "Technical articles & notes" },
  { label: "YouTube", url: "https://www.youtube.com/@kleinbem-dev", category: "Writing", hint: "Engineering demos, local AI & NixOS benchmarks" },
  { label: "NixOS Discourse", url: "https://discourse.nixos.org/u/kleinbem", category: "Social", hint: "NixOS & Nixpkgs community" },
  { label: "X / Twitter", url: "https://x.com/kleinbem", category: "Social" },
];
