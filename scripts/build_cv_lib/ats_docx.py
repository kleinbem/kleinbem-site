"""Single-column pure-OOXML ATS DOCX writer."""

from __future__ import annotations

import xml.sax.saxutils as xml_esc
import zipfile
from pathlib import Path

from .models import SKILL_GROUPS, CvBundle, PrivateContact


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
