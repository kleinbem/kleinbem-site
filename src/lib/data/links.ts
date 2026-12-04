// Edit these to point at your real profiles.
export type LinkEntry = {
  label: string;
  url: string;
  category: "Professional" | "Code" | "Writing" | "Social";
  hint?: string;
};

export const links: LinkEntry[] = [
  { label: "GitHub", url: "https://github.com/kleinbem", category: "Code", hint: "Personal repos, Mesh-LLM, llama.cpp & NixOS work" },
  { label: "GitHub Org", url: "https://github.com/kleinbem-dev", category: "Code", hint: "Standalone tools: cadre, revue, nix-gantry, nix-detour" },
  { label: "Hugging Face", url: "https://huggingface.co/kleinbem", category: "Code", hint: "Edge GGUFs, benchmark datasets & Spaces" },
  { label: "Email", url: "mailto:martin.kleinberger@kleinbem.dev", category: "Professional", hint: "Direct contact" },
  { label: "Resume / CV", url: "/experience", category: "Professional", hint: "Role history & engineering focus" },
  { label: "LinkedIn", url: "https://www.linkedin.com/in/martin-kleinberger", category: "Professional", hint: "Career background" },
  { label: "Substack", url: "https://kleinbem.substack.com", category: "Writing", hint: "Newsletter — notes & long-form writing" },
  { label: "YouTube", url: "https://www.youtube.com/@kleinbem-dev", category: "Writing", hint: "Engineering demos, local AI & NixOS benchmarks" },
  { label: "X / Twitter", url: "https://x.com/kleinbem", category: "Social" },
];
