"""HTML/CSS CV renderer, circular avatar generator, and LibreOffice PDF conversion."""

from __future__ import annotations

import base64
import html
import shutil
import subprocess
from pathlib import Path

from .models import PROOF_ITEMS, SKILL_GROUPS, CvBundle, PrivateContact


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
