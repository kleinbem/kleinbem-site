// Read by /experience, /api/experience, MCP get_experience, and the local 2026 CV generator.
export type Role = {
  title: string;
  org: string;
  period: string;
  summary: string;
  highlights: string[];
};

export type EducationEntry = {
  degree: string;
  institution: string;
  location: string;
  period: string;
  focus?: string;
};

export type CertificationEntry = {
  name: string;
  issuer: string;
  year: string;
  url?: string;
};

export const experience: Role[] = [
  {
    title: "Principal Systems & Local AI Engineer",
    org: "KLEINBEM · Open Source (Mesh-LLM / Nixpkgs)",
    period: "Sep 2024 — Present",
    summary:
      "Independent engineering and consulting at KLEINBEM (launched Jan 2026 following dedicated local-AI and systems R&D from Sep 2024): shipping edge LLM runtimes, reproducible benchmarks, and declarative NixOS fleet tooling.",
    highlights: [
      "Built layerstream-plugin (Rust/C++): out-of-core GGUF streaming on stock llama.cpp (CUDA/Vulkan/Metal, sparse MoE + TinyLFU cache, speculative verification, 0 MB idle VRAM, PyO3 & napi-rs bindings) verified across 130+ bare-metal Jetson Orin Nano INA3221 energy runs (4.6 J/tok vs 288 J/tok AirLLM).",
      "Built mesh-distill-plugin (Rust): idle-GPU Mixture-of-Agents distillation engine & Mesh-LLM v3 plugin with instant SIGKILL inference preemption (0 MB idle VRAM), deterministic SQLite/jq execution verification, and #3298 worker-draft DPO mining — achieving 18x strict pass rate (1/50 -> 18/50) and 63.2% teacher-gap closure on an 8 GB Orin Nano.",
      "Contributed 75 merged PRs across Mesh-LLM (70, incl. #3298 MoA capture) and Skippy (5) covering plugin runtime, exclusive_gpu handoff, cross-platform reliability, and NixOS packaging; listed contributor on the AAIF Sandbox proposal.",
      "Nixpkgs maintainer (maintainers.kleinbem, 17 merged PRs): packaged mesh-llm, skippy-native-runtime, nixos/mesh-llm, pi-acp, and co-maintain buzz-cli; upstream llama.cpp contributor (#30981 merged; #32893 & #32951 open for zero-patch tensor/KV hooks).",
      "Published reproducible evaluation suites and interactive Hugging Face Spaces (hf-bench, asr-to-tool-bench), zero-GPU Mesh-LLM test harness (mesh-dev-plugin), local Linux meeting copilot (meet-cue), and declarative NixOS fleet tools (nix-gantry, nix-detour, cadre, revue, attic-ui, coderabbit-steward).",
    ],
  },
  {
    title: "Tech Architecture Associate Manager",
    org: "Accenture CIO · Dublin, Ireland",
    period: "May 2021 — Aug 2024",
    summary:
      "Internal multi-cloud platform engineering and DevSecOps within Accenture CIO (Global Managed Cloud Services / Cloud First), modernizing internal AWS, Azure, and GCP infrastructure.",
    highlights: [
      "Built and stabilized an internal multi-cloud (AWS, Azure, GCP) discovery, inventory, and PaaS reporting platform using Python, Node.js, and React.js microservices on Azure DevOps.",
      "Extended multi-cloud discovery collectors, inventory APIs, and GCP/PaaS reporting pipelines; led cross-team PaaS reporting kickoffs and knowledge-transfer sessions.",
      "Engineered cloud operations automation (VM Power Schedule and Maintenance Mode), Datadog/Synthetics production monitoring, and server security compliance (Tanium / MDE).",
      "Owned Azure DevOps CI/CD pipelines and AppSec remediation (Veracode SAST sandbox fixes and Node.js/npm SCA vulnerability patching); delivered early Cloud Lifecycle Management services in Python and React.",
      "Initiated cross-team Agile Connect syncs and sprint demos; earned Accenture Certified Technology Architect Associate (2024), Atlassian Agile at Scale Technical Delivery (2023), and FY23 IS Elite Advocate.",
    ],
  },
  {
    title: "Application Development Associate Manager",
    org: "Accenture · Zurich, Switzerland",
    period: "May 2009 — Aug 2018",
    summary:
      "Led engineering quality, security controls, and large-scale platform migrations for major European financial and life-science organizations.",
    highlights: [
      "Fresenius Health Care (Principal Quality Lead): delivered on-site in Switzerland and Lisbon, Portugal, guiding 5 scrum teams (25 engineers across Lisbon and Manila, Philippines) on an AWS / SAP Cloud medical-device platform, owning security code audits, DevOps, and release performance.",
      "UBS (Development Lead): led Federal Reserve (FED) regulatory security logging/monitoring onboarding and Client Data Protection controls (Splunk, Python, SQL).",
      "Allianz (Architect & Engineer, 5 years): migrated core z/OS insurance services to Linux across a 50+ person global transformation.",
      "Commerzbank (Migrations Architect): spent 20 months on-site in Germany and 6 months on-site in Manila, Philippines building up and training a 120-person offshore build team and quality tooling during the Dresdner Bank post-merger IT migration.",
    ],
  },
  {
    title: "Application Development Specialist",
    org: "Accenture · Vienna, Austria",
    period: "Nov 2005 — Apr 2009",
    summary:
      "Integration Solution Architect and team lead across banking, payment processing, and public health infrastructure.",
    highlights: [
      "Credit Suisse (Switzerland): designed enterprise integration architecture for loans and mortgages platform renewal, transitioning delivery to Bangalore, India.",
      "First Data International: led stabilization and knowledge transfer for payment terminal and electronic wallet systems on Linux/J2EE.",
      "Austrian Social Security Institutions & BAWAG P.S.K.: delivered centralized health-insurance registry transition (AIX/CORBA) and core banking integration (Basel II).",
    ],
  },
  {
    title: "Systems & Software Engineer",
    org: "Freelance & ARWAG Holding AG · Vienna, Austria",
    period: "Sep 1993 — Oct 2005",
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
  "Multi-Cloud & IaC (AWS / Azure / GCP)",
];

export const education: EducationEntry[] = [
  {
    degree: "BSc (Hons) Computing",
    institution: "University of Central Lancashire",
    location: "Preston, UK",
    period: "2011 — 2014",
    focus: "Advanced Software Engineering, Database Systems, Honours Project (XML QA Framework)",
  },
  {
    degree: "Engineer (Ing. / equiv. CEng)",
    institution: "HTL Spengergasse",
    location: "Vienna, Austria",
    period: "1998 — 2002",
    focus: "Computer Engineering, Network & Distributed Systems",
  },
];

export const certifications: CertificationEntry[] = [
  {
    name: "DeepLearning.AI TensorFlow Developer Specialization",
    issuer: "DeepLearning.AI",
    year: "2024",
    url: "https://www.coursera.org/account/accomplishments/specialization/IO9FAZ9DLEXG",
  },
  {
    name: "Certified Technology Architect Associate",
    issuer: "Accenture Master Technology Architect Programme",
    year: "2024",
  },
  {
    name: "Agile at Scale Technical Delivery Accreditation",
    issuer: "Atlassian",
    year: "2023",
    url: "https://enable.atlassian.com/student/award/4ASMyuN9UZ3WmB6JfJ2FnFoz",
  },
  {
    name: "FY23 IS Elite Advocate",
    issuer: "Accenture",
    year: "2023",
    url: "https://bcert.me/skarfcaez",
  },
  {
    name: "AWS Certified DevOps Engineer – Professional & Solutions Architect – Associate",
    issuer: "Amazon Web Services",
    year: "2019–2023",
  },
  {
    name: "Professional Scrum Master I (PSM I) & ICAgile ICP-PDM",
    issuer: "Scrum.org / ICAgile",
    year: "2021–2023",
    url: "https://www.scrum.org/certificates/644060",
  },
];

export const languages: string[] = ["German (Native)", "English (Fluent)"];
