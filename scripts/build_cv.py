#!/usr/bin/env python3
"""Generate 2026 Master CV suite directly from kleinbem-site TypeScript SSOT.

Reads `src/lib/data/{site,links,experience}.ts` via Node 22 (`--experimental-strip-types`)
and optionally overlays private contact details (phone, full location, references) from
`~/.config/kleinbem/private_contact.json` (never committed to Git).

Outputs under `dist/cv/` (or `--out-dir`):
  - Martin_Kleinberger_CV_2026.pdf        (2-page styled PDF, photo-free)
  - Martin_Kleinberger_CV_2026_Photo.pdf  (2-page styled PDF with circular avatar)
  - Martin_Kleinberger_CV_2026_ATS.docx   (single-column pure-OOXML ATS DOCX)
  - Martin_Kleinberger_CV_2026_ATS.txt    (plaintext ATS version)

Usage:
  python3 scripts/build_cv.py
  python3 scripts/build_cv.py --sync-gdrive
  python3 scripts/build_cv.py --skip-pdf --out-dir /tmp/cv-test
"""

from __future__ import annotations

import argparse
import base64
import html
import json
import os
import re
import shutil
import subprocess
import tempfile
import xml.sax.saxutils as xml_esc
import zipfile
from collections.abc import Sequence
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
        "Rust, C++ / FFI (llama.cpp, PyO3, napi-rs), Python, CUDA (sm_87), "
        "Vulkan, Metal, GGUF, MCP / ACP, PyTorch",
    ),
    (
        "Cloud & Infrastructure",
        "Nix / NixOS, Linux, AWS, Azure, GCP, OpenTofu / Terraform, "
        "Docker / systemd-nspawn, Azure DevOps, CI/CD, SOPS / age, Jujutsu / Git",
    ),
    (
        "Web & Security",
        "TypeScript, SvelteKit, React.js, Node.js, SQL / SQLite, "
        "Datadog / Synthetics, Veracode SAST / SCA, Tanium / MDE",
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


def _bold_leadin(text: str) -> str:
    """Bold the prefix before the first ':' if it is a concise label (<= 68 chars)."""
    idx = text.find(":")
    if 0 < idx <= 68:
        return f"<strong>{html.escape(text[: idx + 1])}</strong>{html.escape(text[idx + 1 :])}"
    return html.escape(text)


def _render_role_html(role: dict[str, object]) -> str:
    highlights = role.get("highlights")
    bullet_items = (
        [str(item) for item in highlights] if isinstance(highlights, list) else []
    )
    bullets = "\n".join(f"<li>{_bold_leadin(item)}</li>" for item in bullet_items)
    return f"""
    <div class="role">
      <table class="role-hdr" width="100%" cellspacing="0" cellpadding="0">
        <tr>
          <td class="role-left"><strong>{html.escape(str(role["title"]))}</strong> &mdash; <span class="org">{html.escape(str(role["org"]))}</span></td>
          <td class="role-right" align="right">{html.escape(str(role["period"]))}</td>
        </tr>
      </table>
      <p class="role-sum">{html.escape(str(role["summary"]))}</p>
      <ul>{bullets}</ul>
    </div>"""


def render_cv_html(
    bundle: CvBundle, priv: PrivateContact, *, avatar_png_b64: str | None = None
) -> str:
    """Render the exact 2-page A4 HTML layout for LibreOffice PDF conversion."""
    esc = html.escape
    links_html = " &nbsp;&middot;&nbsp; ".join(
        f'<a href="{esc(url)}">{esc(label)}</a>' for label, url in bundle.header_links
    )
    skills_rows = "\n".join(
        f'<tr><td class="sk-k" valign="top">{esc(k)}</td><td class="sk-v" valign="top">{esc(v)}</td></tr>'
        for k, v in SKILL_GROUPS
    )
    proof_rows = "\n".join(
        f'<li><a href="{esc(u)}"><strong>{esc(t)}</strong></a> &mdash; {esc(d)}</li>'
        for t, u, d in PROOF_ITEMS
    )
    edu_rows = "\n".join(
        f"""<tr>
      <td valign="top"><strong>{esc(str(e["degree"]))}</strong> &mdash; {esc(str(e["institution"]))}, {esc(str(e["location"]))}
      {f'<br><span class="muted">{esc(str(e["focus"]))}</span>' if e.get("focus") else ""}</td>
      <td class="role-right" align="right" valign="top">{esc(str(e["period"]))}</td>
    </tr>"""
        for e in bundle.education
    )
    cert_inline = " &nbsp;&middot;&nbsp; ".join(
        f'<strong>{esc(str(c["name"]))}</strong> <span class="muted">({esc(str(c["year"]))})</span>'
        for c in bundle.certifications
    )

    recent_html = _render_role_html(bundle.experience[0]) if bundle.experience else ""
    prior_html = "\n".join(_render_role_html(r) for r in bundle.experience[1:])
    loc_line = (
        f"{esc(priv.location)} &middot; {esc(priv.phone)}"
        if priv.phone
        else esc(priv.location)
    )

    avatar_td = (
        f'<td width="60" valign="middle" style="padding-right: 9pt;">'
        f'<img src="data:image/png;base64,{avatar_png_b64}" width="54" height="54" alt="{esc(bundle.name)}" />'
        f"</td>"
        if avatar_png_b64
        else ""
    )
    valign = "middle" if avatar_png_b64 else "bottom"

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{esc(bundle.name)} — CV 2026</title>
<style>
  @page {{ size: A4; margin: 10mm 12.5mm 10mm 12.5mm; }}
  body {{
    font-family: "Liberation Sans", "DejaVu Sans", Arial, sans-serif;
    color: #111827;
    font-size: 8.9pt;
    line-height: 1.32;
    margin: 0;
  }}
  a {{ color: #1d4ed8; text-decoration: none; }}
  .hdr-table {{ border-bottom: 1.6pt solid #0f172a; padding-bottom: 6pt; margin-bottom: 8pt; }}
  .name {{ font-size: 18pt; font-weight: bold; color: #0f172a; margin: 0; line-height: 1.1; }}
  .subtitle {{ font-size: 9.8pt; font-weight: bold; color: #1e40af; margin-top: 2pt; }}
  .contact {{ font-size: 8.3pt; color: #334155; line-height: 1.45; }}
  h2 {{
    font-size: 8.8pt;
    font-weight: bold;
    text-transform: uppercase;
    letter-spacing: 0.7pt;
    color: #1e40af;
    border-bottom: 0.75pt solid #cbd5e1;
    padding-bottom: 2pt;
    margin: 7.5pt 0 4pt 0;
  }}
  p.summary {{ margin: 0 0 3.5pt 0; color: #1f2937; }}
  .role {{ margin-bottom: 5.5pt; }}
  .role-hdr td {{ padding: 0; }}
  .role-left {{ font-size: 9.2pt; color: #0f172a; }}
  .org {{ color: #334155; font-weight: normal; }}
  .role-right {{ font-size: 8.2pt; color: #475569; white-space: nowrap; font-weight: bold; }}
  .role-sum {{ margin: 1pt 0 2pt 0; font-size: 8.4pt; color: #475569; font-style: italic; }}
  ul {{ margin: 1.5pt 0 0 0; padding-left: 14pt; }}
  li {{ margin-bottom: 1.8pt; }}
  .sk-table {{ border-collapse: collapse; margin-top: 2pt; }}
  .sk-table td {{ padding: 2pt 0; font-size: 8.8pt; }}
  .sk-k {{ width: 112pt; font-weight: bold; color: #0f172a; padding-right: 8pt; white-space: nowrap; }}
  .sk-v {{ color: #1f2937; }}
  .edu-table {{ border-collapse: collapse; }}
  .edu-table td {{ padding: 2.5pt 0; font-size: 8.9pt; }}
  .muted {{ color: #475569; font-size: 8.3pt; }}
  .footer-bar {{ margin-top: 8pt; padding-top: 5pt; border-top: 0.75pt solid #cbd5e1; font-size: 8.5pt; color: #334155; }}
</style>
</head>
<body>
  <table class="hdr-table" width="100%" cellspacing="0" cellpadding="0">
    <tr>
      {avatar_td}
      <td valign="{valign}">
        <div class="name">{esc(bundle.name)}</div>
        <div class="subtitle">{esc(bundle.role)}</div>
      </td>
      <td class="contact" align="right" valign="{valign}">
        {loc_line}<br>
        <a href="mailto:{esc(bundle.email)}">{esc(bundle.email)}</a><br>
        {links_html}
      </td>
    </tr>
  </table>

  <h2>Profile</h2>
  <p class="summary">{esc(bundle.bio)}</p>

  <h2>Systems, Local AI &amp; Open-Source Engineering</h2>
  {recent_html}

  <h2>Selected Public Proof &amp; Benchmarks</h2>
  <ul>{proof_rows}</ul>

  <h2>Core Technical Skills</h2>
  <table class="sk-table" width="100%" cellspacing="0" cellpadding="0">
    {skills_rows}
  </table>

  <h2 style="page-break-before: always;">Prior Industry Experience</h2>
  {prior_html}

  <h2>Education</h2>
  <table class="edu-table" width="100%" cellspacing="0" cellpadding="0">
    {edu_rows}
  </table>

  <h2>Selected Certifications &amp; Recognition</h2>
  <p class="summary">{cert_inline}</p>

  <div class="footer-bar">
    <strong>Languages:</strong> {esc(" · ".join(bundle.languages))} &nbsp;&middot;&nbsp; <strong>References:</strong> {esc(priv.references)}
  </div>
</body>
</html>
"""


def _build_circular_avatar_b64(avatar_jpg: Path, tmp_dir: Path) -> str | None:
    """Create a 160x160 circular PNG with transparent corners using ImageMagick."""
    magick_bin = shutil.which("magick")
    if magick_bin is None or not avatar_jpg.is_file():
        return None
    out_png = tmp_dir / "avatar_circle.png"
    proc = subprocess.run(
        [
            magick_bin,
            str(avatar_jpg),
            "-resize",
            "160x160^",
            "-gravity",
            "center",
            "-extent",
            "160x160",
            "(",
            "-size",
            "160x160",
            "xc:none",
            "-fill",
            "white",
            "-draw",
            "circle 80,80 80,0",
            ")",
            "-alpha",
            "off",
            "-compose",
            "CopyOpacity",
            "-composite",
            str(out_png),
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0 or not out_png.is_file():
        return None
    return base64.b64encode(out_png.read_bytes()).decode("ascii")


def _convert_html_to_pdf(
    html_content: str, stem: str, out_pdf: Path, tmp_dir: Path
) -> None:
    """Convert rendered HTML to PDF using headless LibreOffice StarWriter."""
    soffice_bin = shutil.which("soffice")
    if soffice_bin is None:
        raise FileNotFoundError(
            "soffice not found on PATH (pass --skip-pdf to skip PDFs)"
        )
    html_path = tmp_dir / f"{stem}.html"
    html_path.write_text(html_content, encoding="utf-8")
    subprocess.run(
        [
            soffice_bin,
            "--headless",
            "--infilter=HTML (StarWriter)",
            "--convert-to",
            "pdf",
            "--outdir",
            str(tmp_dir),
            str(html_path),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    shutil.move(str(tmp_dir / f"{stem}.pdf"), str(out_pdf))


def _w_p(
    text: str,
    *,
    bold: bool = False,
    size_half_pt: int = 20,
    space_after: int = 70,
    heading: bool = False,
) -> str:
    escaped = xml_esc.escape(text)
    b_xml = "<w:b/>" if bold or heading else ""
    color = '<w:color w:val="1E40AF"/>' if heading else ""
    sz = f'<w:sz w:val="{size_half_pt}"/><w:szCs w:val="{size_half_pt}"/>'
    ppr = f'<w:pPr><w:spacing w:after="{space_after}"/></w:pPr>'
    return f'<w:p>{ppr}<w:r><w:rPr>{b_xml}{color}{sz}</w:rPr><w:t xml:space="preserve">{escaped}</w:t></w:r></w:p>'


def write_ats_docx(bundle: CvBundle, priv: PrivateContact, out_path: Path) -> None:
    """Write a single-column, table-free pure OOXML DOCX for ATS portals."""
    ats_urls = " | ".join(url for _, url in bundle.header_links)
    contact_parts = [priv.location, bundle.email]
    if priv.phone:
        contact_parts.append(priv.phone)
    contact_line = " | ".join(contact_parts)

    paras = [
        _w_p(bundle.name, bold=True, size_half_pt=32, space_after=40),
        _w_p(bundle.role, bold=True, size_half_pt=22, space_after=40),
        _w_p(contact_line, size_half_pt=19, space_after=30),
        _w_p(ats_urls, size_half_pt=19, space_after=130),
        _w_p("SUMMARY", heading=True, size_half_pt=22, space_after=50),
        _w_p(bundle.bio, size_half_pt=20, space_after=110),
        _w_p("EXPERIENCE", heading=True, size_half_pt=22, space_after=50),
    ]
    for role in bundle.experience:
        paras.append(
            _w_p(
                f"{role['title']} — {role['org']} ({role['period']})",
                bold=True,
                size_half_pt=21,
                space_after=30,
            )
        )
        paras.append(_w_p(str(role["summary"]), size_half_pt=19, space_after=40))
        highlights = role.get("highlights")
        if isinstance(highlights, list):
            paras.extend(
                _w_p(f"• {bullet}", size_half_pt=20, space_after=45)
                for bullet in highlights
            )
        paras.append(_w_p("", size_half_pt=10, space_after=35))

    paras.append(
        _w_p("TECHNICAL SKILLS", heading=True, size_half_pt=22, space_after=50)
    )
    for k, v in SKILL_GROUPS:
        paras.append(_w_p(f"{k}: {v}", size_half_pt=20, space_after=45))

    paras.append(_w_p("EDUCATION", heading=True, size_half_pt=22, space_after=50))
    for edu in bundle.education:
        focus = f" ({edu['focus']})" if edu.get("focus") else ""
        paras.append(
            _w_p(
                f"• {edu['degree']} — {edu['institution']}, {edu['location']} ({edu['period']}){focus}",
                size_half_pt=20,
                space_after=45,
            )
        )

    paras.append(
        _w_p(
            "CERTIFICATIONS & RECOGNITION",
            heading=True,
            size_half_pt=22,
            space_after=50,
        )
    )
    paras.extend(
        _w_p(
            f"• {cert['name']} — {cert['issuer']} ({cert['year']})",
            size_half_pt=20,
            space_after=40,
        )
        for cert in bundle.certifications
    )

    paras.append(
        _w_p(
            f"Languages: {' | '.join(bundle.languages)} | References: {priv.references}",
            size_half_pt=20,
            space_after=40,
        )
    )

    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f'<w:body>{"".join(paras)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="960" w:right="960" w:bottom="960" w:left="960"/></w:sectPr>'
        "</w:body></w:document>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/>'
        "</Relationships>"
    )
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("word/document.xml", doc_xml)


def write_ats_txt(bundle: CvBundle, priv: PrivateContact, out_path: Path) -> None:
    """Write a clean plaintext ATS CV."""
    ats_urls = " | ".join(url for _, url in bundle.header_links)
    contact_parts = [priv.location, bundle.email]
    if priv.phone:
        contact_parts.append(priv.phone)

    lines = [
        bundle.name,
        bundle.role,
        " | ".join(contact_parts),
        ats_urls,
        "",
        "SUMMARY",
        bundle.bio,
        "",
        "EXPERIENCE",
    ]
    for role in bundle.experience:
        lines.append(f"{role['title']} — {role['org']} ({role['period']})")
        lines.append(str(role["summary"]))
        highlights = role.get("highlights")
        if isinstance(highlights, list):
            lines.extend(f"- {bullet}" for bullet in highlights)
        lines.append("")

    lines.append("TECHNICAL SKILLS")
    lines.extend(f"- {k}: {v}" for k, v in SKILL_GROUPS)
    lines.extend(
        ["", "EDUCATION"]
        + [
            f"- {e['degree']} — {e['institution']}, {e['location']} ({e['period']})"
            f"{f' ({e["focus"]})' if e.get('focus') else ''}"
            for e in bundle.education
        ]
    )
    lines.extend(
        ["", "CERTIFICATIONS & RECOGNITION"]
        + [
            f"- {c['name']} — {c['issuer']} ({c['year']})"
            for c in bundle.certifications
        ]
    )
    lines.extend(
        [
            "",
            f"Languages: {' | '.join(bundle.languages)} | References: {priv.references}",
        ]
    )
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def build_all(
    repo_root: Path,
    out_dir: Path,
    *,
    private_config: Path | None,
    skip_pdf: bool = False,
    skip_photo: bool = False,
    sync_gdrive_dir: Path | None = None,
) -> list[Path]:
    """Build CV files from repo_root into out_dir and optionally copy to Google Drive."""
    out_dir.mkdir(parents=True, exist_ok=True)
    bundle = load_cv_bundle(repo_root)
    priv = load_private_contact(private_config)
    outputs: list[Path] = []

    docx_path = out_dir / "Martin_Kleinberger_CV_2026_ATS.docx"
    txt_path = out_dir / "Martin_Kleinberger_CV_2026_ATS.txt"
    write_ats_docx(bundle, priv, docx_path)
    write_ats_txt(bundle, priv, txt_path)
    outputs.extend([docx_path, txt_path])

    if not skip_pdf:
        with tempfile.TemporaryDirectory(prefix="cv-build-") as tmp:
            tmp_dir = Path(tmp)
            plain_html = render_cv_html(bundle, priv)
            pdf_path = out_dir / "Martin_Kleinberger_CV_2026.pdf"
            _convert_html_to_pdf(plain_html, "cv_2026_plain", pdf_path, tmp_dir)
            outputs.append(pdf_path)

            if not skip_photo:
                avatar_src = repo_root / "static" / "avatar.jpg"
                avatar_b64 = _build_circular_avatar_b64(avatar_src, tmp_dir)
                if avatar_b64 is None:
                    raise RuntimeError(
                        f"Failed to build circular avatar from {avatar_src} "
                        "(ensure static/avatar.jpg and ImageMagick `magick` are available, or pass --skip-photo)."
                    )
                photo_html = render_cv_html(bundle, priv, avatar_png_b64=avatar_b64)
                photo_pdf = out_dir / "Martin_Kleinberger_CV_2026_Photo.pdf"
                _convert_html_to_pdf(photo_html, "cv_2026_photo", photo_pdf, tmp_dir)
                outputs.append(photo_pdf)

    if sync_gdrive_dir is not None:
        sync_gdrive_dir.mkdir(parents=True, exist_ok=True)
        for src in outputs:
            shutil.copy2(src, sync_gdrive_dir / src.name)

    return sorted(outputs, key=lambda p: p.name)


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=None,
        help="Destination directory (default: <repo>/dist/cv).",
    )
    parser.add_argument(
        "--private-config",
        type=Path,
        default=Path(os.environ.get("CV_PRIVATE_CONFIG", str(DEFAULT_PRIVATE_CONFIG))),
        help="Optional local JSON file with private location/phone/references.",
    )
    parser.add_argument(
        "--skip-pdf",
        action="store_true",
        help="Generate ATS DOCX and TXT only (skip LibreOffice PDF rendering).",
    )
    parser.add_argument(
        "--skip-photo",
        action="store_true",
        help="Skip building the photo PDF variant (useful when ImageMagick is absent).",
    )
    parser.add_argument(
        "--sync-gdrive",
        action="store_true",
        help=f"Copy generated CV files to {DEFAULT_GDRIVE_DIR}.",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """Entry point."""
    args = parse_args(argv)
    repo_root = Path(__file__).resolve().parent.parent
    out_dir = args.out_dir if args.out_dir is not None else (repo_root / "dist" / "cv")
    sync_dir = DEFAULT_GDRIVE_DIR if args.sync_gdrive else None
    outputs = build_all(
        repo_root,
        out_dir,
        private_config=args.private_config,
        skip_pdf=args.skip_pdf,
        skip_photo=args.skip_photo,
        sync_gdrive_dir=sync_dir,
    )
    print("Generated CVs:", [p.name for p in outputs])
    if sync_dir is not None:
        print(f"Synced to {sync_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
