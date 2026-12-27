"""GitHub /user and /user/social_accounts sync via gh CLI."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from collections.abc import Sequence

from .http import _norm_url
from .models import GITHUB_HOST, SsotProfile, SyncResult


def _gh_api(
    args: Sequence[str],
    *,
    stdin_text: str | None = None,
    gh_token: str | None = None,
) -> subprocess.CompletedProcess[str]:
    """Invoke `gh api` pinned explicitly to github.com."""
    env = dict(os.environ)
    if gh_token:
        env["GH_TOKEN"] = gh_token
    return subprocess.run(
        ["gh", "api", "--hostname", GITHUB_HOST, *args],
        input=stdin_text,
        check=False,
        capture_output=True,
        text=True,
        env=env,
    )


def sync_github(ssot: SsotProfile, *, apply: bool) -> SyncResult:
    """Audit or patch GitHub /user and /user/social_accounts via gh CLI."""
    if shutil.which("gh") is None:
        print("[github] SKIP: `gh` CLI not found on PATH")
        return SyncResult()

    gh_profile_token = os.environ.get("GH_PROFILE_TOKEN") or None
    if os.environ.get("GITHUB_ACTIONS") == "true" and not gh_profile_token:
        print("[github] SKIP: GH_PROFILE_TOKEN not set in GitHub Actions")
        return SyncResult()

    # Verify authenticated identity against canonical SSOT owner before any write.
    id_proc = _gh_api(["/user"], gh_token=gh_profile_token)
    if id_proc.returncode != 0:
        print(f"[github] WARN: cannot read /user ({id_proc.stderr.strip()})")
        return SyncResult(errors=1)

    try:
        user_data = json.loads(id_proc.stdout)
    except json.JSONDecodeError as exc:
        print(f"[github] WARN: invalid JSON from /user ({exc})")
        return SyncResult(errors=1)
    if not isinstance(user_data, dict):
        print("[github] WARN: unexpected /user payload shape")
        return SyncResult(errors=1)

    actual_login = str(user_data.get("login") or "")
    if actual_login.lower() != ssot.github_login.lower():
        print(
            f"[github] ERROR: authenticated as {actual_login!r}, "
            f"expected {ssot.github_login!r}; refusing to sync"
        )
        return SyncResult(errors=1)

    soc_proc = _gh_api(["/user/social_accounts"], gh_token=gh_profile_token)
    if soc_proc.returncode != 0:
        print(
            f"[github] WARN: cannot read /user/social_accounts ({soc_proc.stderr.strip()})"
        )
        return SyncResult(errors=1)

    try:
        soc_raw = json.loads(soc_proc.stdout)
    except json.JSONDecodeError as exc:
        print(f"[github] WARN: invalid JSON from /user/social_accounts ({exc})")
        return SyncResult(errors=1)
    if not isinstance(soc_raw, list):
        print("[github] WARN: unexpected /user/social_accounts payload shape")
        return SyncResult(errors=1)

    current_urls = [
        str(item["url"]) for item in soc_raw if isinstance(item, dict) and "url" in item
    ]
    want_norm = {_norm_url(u): u for u in ssot.desired_github_socials}
    seen_norm: set[str] = set()
    to_remove: list[str] = []
    for url in current_urls:
        norm = _norm_url(url)
        if norm not in want_norm or norm in seen_norm:
            to_remove.append(url)
        else:
            seen_norm.add(norm)
    to_add = [orig for norm, orig in want_norm.items() if norm not in seen_norm]

    drift_count = 0
    socials_updated = False
    if not to_remove and not to_add:
        print("[github] OK: /user/social_accounts match SSOT")
    elif not apply:
        drift_count += len(to_remove) + len(to_add)
        if to_remove:
            print(f"[github] DRIFT social_accounts extra: {to_remove}")
        if to_add:
            print(f"[github] DRIFT social_accounts missing: {to_add}")
    else:
        if to_remove:
            del_proc = _gh_api(
                ["-X", "DELETE", "/user/social_accounts", "--input", "-"],
                stdin_text=json.dumps({"account_urls": to_remove}),
                gh_token=gh_profile_token,
            )
            if del_proc.returncode != 0:
                print(
                    "[github] ERROR removing /user/social_accounts: "
                    f"{del_proc.stderr.strip()}"
                )
                return SyncResult(errors=1)
        if to_add:
            add_proc = _gh_api(
                ["-X", "POST", "/user/social_accounts", "--input", "-"],
                stdin_text=json.dumps({"account_urls": to_add}),
                gh_token=gh_profile_token,
            )
            if add_proc.returncode != 0:
                print(
                    "[github] ERROR adding /user/social_accounts: "
                    f"{add_proc.stderr.strip()}"
                )
                return SyncResult(errors=1)
        socials_updated = True
        print(
            f"[github] UPDATED /user/social_accounts (+{len(to_add)} / -{len(to_remove)})"
        )

    if socials_updated:
        refreshed = _gh_api(["/user"], gh_token=gh_profile_token)
        if refreshed.returncode != 0:
            print(f"[github] WARN: cannot re-read /user ({refreshed.stderr.strip()})")
            return SyncResult(errors=1)
        try:
            refreshed_data = json.loads(refreshed.stdout)
        except json.JSONDecodeError as exc:
            print(f"[github] WARN: invalid JSON re-reading /user ({exc})")
            return SyncResult(errors=1)
        if not isinstance(refreshed_data, dict):
            print("[github] WARN: unexpected /user payload shape")
            return SyncResult(errors=1)
        user_data = refreshed_data

    expected_fields = {
        "name": ssot.name,
        "bio": ssot.github_bio,
        "blog": ssot.site_url,
        "company": ssot.github_company,
        "twitter_username": ssot.twitter_username,
    }
    drifted = {
        key: (user_data.get(key), want)
        for key, want in expected_fields.items()
        if (user_data.get(key) or "") != want
    }

    if not drifted:
        print("[github] OK: /user profile fields match SSOT")
        return SyncResult(drift=drift_count)

    if not apply:
        for key, (got, want) in drifted.items():
            print(f"[github] DRIFT /user.{key}: got={got!r} want={want!r}")
        return SyncResult(drift=drift_count + len(drifted))

    patchable = {
        key: want for key, (_, want) in drifted.items() if key != "twitter_username"
    }
    errors = 0
    if patchable:
        patch_args = ["-X", "PATCH", "/user"]
        for key, want in patchable.items():
            patch_args.extend(["-f", f"{key}={want}"])
        patch = _gh_api(patch_args, gh_token=gh_profile_token)
        if patch.returncode != 0:
            print(
                "[github] ERROR patching /user (run `gh auth refresh -h github.com -s user`): "
                f"{patch.stderr.strip()}"
            )
            return SyncResult(errors=1)
        print(f"[github] UPDATED /user fields: {', '.join(patchable)}")

    if "twitter_username" in drifted:
        print(
            "[github] WARN: /user.twitter_username still differs after social_accounts sync; "
            "verify X/Twitter entry in /user/social_accounts"
        )
        errors += 1

    return SyncResult(errors=errors)
