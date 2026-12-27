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
import os
import shutil
import tempfile
from collections.abc import Sequence
from pathlib import Path

from build_cv_lib.ats_docx import _w_p, write_ats_docx
from build_cv_lib.ats_txt import write_ats_txt
from build_cv_lib.html_pdf import (
    _bold_leadin,
    _build_circular_avatar_b64,
    _convert_html_to_pdf,
    _render_role_html,
    render_cv_html,
)
from build_cv_lib.models import (
    DEFAULT_GDRIVE_DIR,
    DEFAULT_PRIVATE_CONFIG,
    PROOF_ITEMS,
    SKILL_GROUPS,
    CvBundle,
    PrivateContact,
)
from build_cv_lib.ssot import load_cv_bundle, load_private_contact

__all__ = [
    "DEFAULT_GDRIVE_DIR",
    "DEFAULT_PRIVATE_CONFIG",
    "PROOF_ITEMS",
    "SKILL_GROUPS",
    "CvBundle",
    "PrivateContact",
    "_bold_leadin",
    "_build_circular_avatar_b64",
    "_convert_html_to_pdf",
    "_render_role_html",
    "_w_p",
    "build_all",
    "load_cv_bundle",
    "load_private_contact",
    "main",
    "parse_args",
    "render_cv_html",
    "write_ats_docx",
    "write_ats_txt",
]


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
