"""SSOT TypeScript data loader and optional private contact overlay."""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from .models import CvBundle, PrivateContact


def load_private_contact(config_path: Path | None) -> PrivateContact:
    """Load private contact details if config_path exists; otherwise return public defaults."""
    if config_path is None or not config_path.is_file():
        return PrivateContact(
            location="Ireland",
            phone="",
            references="Available on request",
        )
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise TypeError(f"Expected JSON object in {config_path}")
    return PrivateContact(
        location=str(raw.get("location") or "Ireland"),
        phone=str(raw.get("phone") or ""),
        references=str(raw.get("references") or "Available on request"),
    )


def load_cv_bundle(repo_root: Path) -> CvBundle:
    """Load canonical CV data from kleinbem-site TypeScript modules via Node 22."""
    data_dir = (repo_root / "src" / "lib" / "data").resolve()
    site_uri = json.dumps((data_dir / "site.ts").as_uri())
    links_uri = json.dumps((data_dir / "links.ts").as_uri())
    exp_uri = json.dumps((data_dir / "experience.ts").as_uri())
    node_code = (
        f"import {{ site }} from {site_uri};"
        f"import {{ links }} from {links_uri};"
        f"import {{ experience, education, certifications, languages }} from {exp_uri};"
        "console.log(JSON.stringify({ site, links, experience, education, certifications, languages }));"
    )
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", node_code],
        check=True,
        capture_output=True,
        text=True,
    )
    pub = json.loads(proc.stdout)
    if not isinstance(pub, dict):
        raise TypeError("Expected JSON object from kleinbem-site SSOT")

    site = pub["site"]
    wanted_labels = {"GitHub", "Hugging Face", "LinkedIn"}
    header_links: list[tuple[str, str]] = [("kleinbem.dev", "https://www.kleinbem.dev")]
    for entry in pub["links"]:
        if isinstance(entry, dict) and entry.get("label") in wanted_labels:
            url = str(entry["url"])
            short = url.removeprefix("https://www.").removeprefix("https://")
            header_links.append((short, url))

    return CvBundle(
        name=str(site["name"]),
        role=str(site["role"]),
        bio=re.sub(r"\s+", " ", str(site["bio"])).strip(),
        email=str(site["email"]),
        header_links=tuple(header_links),
        experience=tuple(pub["experience"]),
        education=tuple(pub["education"]),
        certifications=tuple(pub["certifications"]),
        languages=tuple(str(lang) for lang in pub["languages"]),
    )
