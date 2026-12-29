"""Collects the findings of a sync pass and renders them as a JSON report."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime

from .models import Finding, Platform, Status

REPORT_SCHEMA: int = 1

# Mildest first, so max() over ranks picks the status a platform reports.
_SEVERITY: tuple[Status, ...] = tuple(Status)


class Report:
    """Findings of one pass, printed as they arrive so the log reads in order."""

    def __init__(self) -> None:
        self._findings: list[Finding] = []

    def add(self, platform: Platform, status: Status, message: str) -> None:
        """Record a finding and print it as `[platform] STATUS: message`."""
        self._findings.append(Finding(platform, status, message))
        print(f"[{platform}] {status.upper()}: {message}")

    @property
    def findings(self) -> tuple[Finding, ...]:
        return tuple(self._findings)


def worst_status(statuses: Sequence[Status]) -> Status:
    """Return the most severe status; raises ValueError on an empty sequence."""
    return max(statuses, key=_SEVERITY.index)


def build_report_payload(
    findings: Sequence[Finding],
    *,
    overall: str,
    applied: bool,
    generated_at: datetime,
    run_url: str | None,
) -> dict[str, object]:
    """Group findings by platform, in first-seen order, for the Studio dashboard.

    `generated_at` must be timezone-aware. `overall` is the pass verdict the
    exit code is derived from ("clean", "drift" or "error").
    """
    if generated_at.tzinfo is None:
        raise ValueError("generated_at must be timezone-aware")
    by_platform: dict[Platform, list[Finding]] = {}
    for finding in findings:
        by_platform.setdefault(finding.platform, []).append(finding)
    return {
        "schema": REPORT_SCHEMA,
        "generated_at": generated_at.isoformat(timespec="seconds"),
        "overall": overall,
        "applied": applied,
        "run_url": run_url,
        "platforms": [
            {
                "id": platform.value,
                "status": worst_status([f.status for f in items]).value,
                "findings": [
                    {"status": f.status.value, "message": f.message} for f in items
                ],
            }
            for platform, items in by_platform.items()
        ],
    }
