"""Rebuilds the CV and replaces the copies on Google Drive, checks first."""

from __future__ import annotations

import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Final

from build_cv import build_all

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

    Raises CvError, leaving the copies on Drive untouched, when the private
    details are missing (the CV would lose its phone number), Drive is not
    mounted, or a PDF does not have the expected pages.
    """
    if not private_config.is_file():
        raise CvError(f"{private_config} is missing")
    if not drive_dir.is_dir():
        raise CvError("the CV folder on Google Drive is not there (not mounted?)")
    # The files hold the phone number, so they only ever exist in a private
    # temporary directory and on Drive.
    with tempfile.TemporaryDirectory(prefix="brand-cv-") as tmp:
        try:
            outputs = build_all(repo_root, Path(tmp), private_config=private_config)
            for pdf in (path for path in outputs if path.suffix == ".pdf"):
                if (pages := page_count(pdf)) != EXPECTED_PAGES:
                    raise CvError(
                        f"{pdf.name} has {pages} pages, expected {EXPECTED_PAGES}"
                    )
            for path in outputs:
                shutil.copy2(path, drive_dir / path.name)
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            if isinstance(exc, CvError):
                raise
            raise CvError(f"the build failed ({type(exc).__name__})") from exc
    return EXPECTED_PAGES
