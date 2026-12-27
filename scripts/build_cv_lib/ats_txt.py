"""Plaintext ATS CV writer."""

from __future__ import annotations

from pathlib import Path

from .models import SKILL_GROUPS, CvBundle, PrivateContact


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
