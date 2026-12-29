"""Collects the findings of a sync pass and renders them as a JSON report."""

from __future__ import annotations

import json
from collections.abc import Sequence
from datetime import datetime
from typing import Final

from .models import Finding, Overall, Platform, Status

REPORT_SCHEMA: int = 1

# The Studio endpoint refuses a larger body (MAX_REPORT_BODY_BYTES in
# src/lib/server/studio/report.ts; a test keeps this one below it).
MAX_REPORT_BYTES: Final[int] = 256 * 1024
_FIRST_FINDING_CAP: Final[int] = 512
# The Studio cuts a message here too; a longer one only costs room.
_MAX_MESSAGE_CHARS: Final[int] = 2000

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


def _worst(items: Sequence[Finding], limit: int | None) -> list[Finding]:
    """The `limit` most severe findings, in the order they were found."""
    if limit is None or len(items) <= limit:
        return list(items)
    by_severity = sorted(
        range(len(items)),
        key=lambda index: _SEVERITY.index(items[index].status),
        reverse=True,
    )
    return [items[index] for index in sorted(by_severity[:limit])]


def build_report_payload(
    findings: Sequence[Finding],
    *,
    overall: Overall,
    applied: bool,
    generated_at: datetime,
    run_url: str | None,
    max_findings: int | None = None,
) -> dict[str, object]:
    """Group findings by platform, in first-seen order, for the Studio dashboard.

    `generated_at` must be timezone-aware. `overall` is the pass verdict the
    exit code is derived from. With `max_findings`, each platform lists only
    its most severe findings and counts the rest in `omitted`; its status
    still covers all of them.
    """
    if generated_at.tzinfo is None:
        raise ValueError("generated_at must be timezone-aware")
    by_platform: dict[Platform, list[Finding]] = {}
    for finding in findings:
        by_platform.setdefault(finding.platform, []).append(finding)
    listed = {
        platform: _worst(items, max_findings) for platform, items in by_platform.items()
    }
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
                "omitted": len(items) - len(listed[platform]),
                "findings": [
                    {
                        "status": f.status.value,
                        "message": f.message[:_MAX_MESSAGE_CHARS],
                    }
                    for f in listed[platform]
                ],
            }
            for platform, items in by_platform.items()
        ],
    }


def render_report(
    findings: Sequence[Finding],
    *,
    overall: Overall,
    applied: bool,
    generated_at: datetime,
    run_url: str | None,
    max_bytes: int = MAX_REPORT_BYTES,
) -> str:
    """Return the report as JSON text of at most `max_bytes` (UTF-8).

    A report that is too large loses its mildest findings first, so what
    needs attention stays in. Raises ValueError if even the platform
    statuses alone do not fit.
    """
    limit: int | None = None
    while True:
        payload = build_report_payload(
            findings,
            overall=overall,
            applied=applied,
            generated_at=generated_at,
            run_url=run_url,
            max_findings=limit,
        )
        text = json.dumps(payload, indent=2) + "\n"
        if len(text.encode("utf-8")) <= max_bytes:
            return text
        if limit == 0:
            raise ValueError(f"the report does not fit in {max_bytes} bytes")
        limit = _FIRST_FINDING_CAP if limit is None else limit // 2
