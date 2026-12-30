"""Client for the agent side of Brand Studio (/api/studio)."""

from __future__ import annotations

import json
from dataclasses import dataclass, field

from .http import post_json


class StudioError(RuntimeError):
    """The Studio answered, but refused the request or made no sense."""


@dataclass(frozen=True, slots=True)
class Studio:
    """The Studio at `base_url`, reached with the agent token."""

    base_url: str
    token: str = field(repr=False)

    def call(self, tool: str, **arguments: object) -> dict[str, object]:
        """Call an MCP tool and return its data; raises StudioError on refusal."""
        answer = post_json(
            f"{self.base_url}/api/studio/mcp",
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": tool, "arguments": arguments},
            },
            token=self.token,
        )
        match answer:
            case {
                "result": {"content": [{"text": str(text)}, *_], "isError": is_error}
            }:
                data = json.loads(text)
            case _:
                raise StudioError(f"{tool}: unexpected answer")
        if not isinstance(data, dict):
            raise StudioError(f"{tool}: unexpected answer")
        if is_error:
            raise StudioError(f"{tool}: {data.get('error', 'refused')}")
        return data

    def send_report(self, report: object) -> None:
        """Store a profile-sync report as the latest one."""
        post_json(f"{self.base_url}/api/studio/report", report, token=self.token)
