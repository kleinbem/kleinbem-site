"""Rebuilds the CV and replaces the copies on Google Drive, checks first."""

from __future__ import annotations

import filecmp
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Final

from build_cv import build_all
from build_cv_lib.ssot import load_private_contact

EXPECTED_PAGES: Final = 2


class CvError(RuntimeError):
    """The CV was not replaced; the message says why."""


def page_count(pdf: Path) -> int:
    """Return the number of pages of `pdf`, as pdfinfo (poppler) counts them."""
    done = subprocess.run(
        ["pdfinfo", str(pdf)], capture_output=True, text=True, check=True
    )
    found = re.search(r"^Pages:\s+(\d+)$", done.stdout, flags=re.MULTILINE)
    if not found:
        raise CvError(f"pdfinfo gave no page count for {pdf.name}")
    return int(found.group(1))


def rebuild(repo_root: Path, private_config: Path, drive_dir: Path) -> int:
    """Build the CV, copy it to `drive_dir` and return the page count.

    Raises CvError before touching the copies on Drive when the private
    details are missing (the CV would lose its phone number), Drive is not
    mounted, or a PDF does not have the expected pages. A failed copy raises it
    too; the next run then copies again.
    """
    if not private_config.is_file():
        raise CvError(f"{private_config} is missing")
    if not load_private_contact(private_config).phone.strip():
        raise CvError(f"{private_config} has no phone number")
    if not drive_dir.is_dir():
        raise CvError("the CV folder on Google Drive is not there (not mounted?)")
    # The files hold the phone number, so they only ever exist in a private
    # temporary directory and on Drive.
    with tempfile.TemporaryDirectory(prefix="brand-cv-") as tmp:
        try:
            outputs = build_all(repo_root, Path(tmp), private_config=private_config)
            pdfs = [path for path in outputs if path.suffix == ".pdf"]
            if not pdfs:
                raise CvError("the build made no PDF")
            for pdf in pdfs:
                if (pages := page_count(pdf)) != EXPECTED_PAGES:
                    raise CvError(
                        f"{pdf.name} has {pages} pages, expected {EXPECTED_PAGES}"
                    )
            # Overwritten in place: a rename would give the file a new id on
            # Drive and break links to it. Drive keeps the earlier version.
            for path in outputs:
                copy = drive_dir / path.name
                shutil.copyfile(path, copy)
                if not filecmp.cmp(path, copy, shallow=False):
                    raise CvError(f"{path.name} on Google Drive is incomplete")
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            if isinstance(exc, CvError):
                raise
            raise CvError(f"the build failed ({type(exc).__name__})") from exc
    return EXPECTED_PAGES
