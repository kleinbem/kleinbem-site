// Read by /experience, /api/experience, and MCP get_experience.
export type Role = {
  title: string;
  org: string;
  period: string;
  summary: string;
  highlights: string[];
};

export const experience: Role[] = [
  {
    title: "Principal Systems & Local AI Engineer",
    org: "KLEINBEM · Open Source (Mesh-LLM / Nixpkgs)",
    period: "2024 — Present",
    summary:
      "Independent engineering and consulting at KLEINBEM (launched Jan 2026 following dedicated AI/systems R&D from late 2024): shipping edge LLM runtimes, reproducible benchmarks, and declarative NixOS fleet tooling.",
    highlights: [
      "Built layerstream-plugin (Rust/C++): out-of-core GGUF streaming on stock llama.cpp (CUDA/Vulkan/Metal, sparse MoE + TinyLFU cache, 0 MB idle VRAM, Python & Node.js bindings) with 130-run Jetson Orin Nano INA3221 energy benchmarks.",
      "Contributed 69 merged PRs to Mesh-LLM and Skippy (plugin runtime, exclusive_gpu handoff, cross-platform reliability); listed contributor on the AAIF Sandbox proposal.",
      "Nixpkgs maintainer (maintainers.kleinbem): packaged mesh-llm, skippy-native-runtime, nixos/mesh-llm, pi-acp, and co-maintain buzz-cli; upstream llama.cpp contributor.",
      "Published reproducible evaluation suites and interactive Hugging Face Spaces (hf-bench, asr-to-tool-bench) plus declarative infrastructure tools (nix-gantry, nix-detour, cadre, revue).",
    ],
  },
  {
    title: "Tech Architecture Associate Manager",
    org: "Accenture · Dublin, Ireland",
    period: "2021 — 2024",
    summary:
      "Led multi-cloud architecture, secure cross-provider integration, and cloud cost optimization initiatives alongside full-stack internal tooling.",
    highlights: [
      "Designed scalable architectures for secure integration across cloud providers.",
      "Built and maintained internal engineering tools using Python, React, and Node.js.",
      "Delivered cloud FinOps cost visibility and concrete expense-reduction recommendations.",
      "Coached distributed teams on agile delivery and engineering standards.",
    ],
  },
  {
    title: "Application Development Associate Manager",
    org: "Accenture · Zurich, Switzerland",
    period: "2009 — 2018",
    summary:
      "Led engineering quality, security controls, and large-scale platform migrations for major European financial and life-science organizations.",
    highlights: [
      "Fresenius Health Care (Principal Quality Lead): guided 5 scrum teams (25 engineers) across Portugal and the Philippines on an AWS / SAP Cloud medical-device platform, owning security code audits, DevOps, and release performance.",
      "UBS (Development Lead): led Federal Reserve (FED) regulatory security logging/monitoring onboarding and Client Data Protection controls (Splunk, Python, SQL).",
      "Allianz (Architect & Engineer, 5 years): migrated core z/OS insurance services to Linux across a 50+ person global transformation.",
      "Commerzbank (Migrations Architect): ramped up and oversaw quality tooling for a 120-person offshore build team during the Dresdner Bank post-merger IT migration.",
    ],
  },
  {
    title: "Application Development Specialist",
    org: "Accenture · Vienna, Austria",
    period: "2005 — 2009",
    summary:
      "Integration Solution Architect and team lead across banking, payment processing, and public health infrastructure.",
    highlights: [
      "Credit Suisse: designed enterprise integration architecture for loans and mortgages platform renewal.",
      "First Data International: led stabilization and knowledge transfer for payment terminal and electronic wallet systems on Linux/J2EE.",
      "Austrian Social Security Institutions & BAWAG P.S.K.: delivered centralized health-insurance registry transition (AIX/CORBA) and core banking integration (Basel II).",
    ],
  },
  {
    title: "Systems & Software Engineer",
    org: "Freelance & ARWAG Holding AG · Vienna, Austria",
    period: "1993 — 2005",
    summary:
      "Built IT and network architecture, automation workflows, and custom ERP/enterprise applications from apprenticeship through independent consulting.",
    highlights: [
      "Designed and operated client Linux/network infrastructure and operational automations as an independent systems engineer (2003–2005).",
      "Engineered custom property-management software and Y2K/ERP systems at ARWAG Holding AG (1993–2002).",
    ],
  },
];

export const skills: string[] = [
  "Rust & C++ / FFI",
  "Local AI & Edge Inference",
  "Linux / NixOS",
  "CUDA / Vulkan / Metal",
  "Distributed Systems",
  "Security & Sandboxing",
  "CI/CD & Reproducible Builds",
  "Cloud & Infrastructure as Code",
];
