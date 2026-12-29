"""Hermetic unit tests for scripts/build_cv.py and scripts/sync_profiles.py."""

from __future__ import annotations

import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS_DIR.parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import build_cv  # noqa: E402
import sync_profiles  # noqa: E402


class SyncProfilesTests(unittest.TestCase):
    def test_inject_hf_backlink_preserves_yaml_frontmatter_and_code_fences(
        self,
    ) -> None:
        raw = (
            "---\n"
            "license: apache-2.0\n"
            "---\n\n"
            "```bash\n"
            "# not a markdown heading\n"
            "echo hi\n"
            "```\n\n"
            "# Real Heading\n\n"
            "- Existing bullet\n"
        )
        out = sync_profiles.inject_hf_backlink(
            raw, "- **Blog**: https://www.kleinbem.dev"
        )
        self.assertTrue(out.startswith("---\nlicense: apache-2.0\n---\n"))
        self.assertIn(
            "# not a markdown heading\necho hi\n```\n\n# Real Heading\n\n- **Blog**: https://www.kleinbem.dev\n- Existing bullet\n",
            out,
        )

    def test_inject_hf_backlink_handles_eof_frontmatter_and_idempotence(self) -> None:
        eof_fm = "---\nlicense: mit\n---"
        out = sync_profiles.inject_hf_backlink(eof_fm, "- https://www.kleinbem.dev")
        self.assertEqual(out, "---\nlicense: mit\n---\n\n- https://www.kleinbem.dev\n")
        self.assertEqual(
            sync_profiles.inject_hf_backlink(out, "- https://www.kleinbem.dev"), out
        )

    def test_parse_blog_post_skips_drafts_and_parses_real_posts(self) -> None:
        posts = sync_profiles.load_published_posts(REPO_ROOT)
        slugs = {p.slug for p in posts}
        self.assertIn("layerstream-orin-nano-benchmarks", slugs)
        self.assertIn("mesh-distill-plugin-orin-nano", slugs)
        for post in posts:
            self.assertTrue(
                post.canonical_url.startswith("https://www.kleinbem.dev/blog/")
            )
            self.assertIn(post.canonical_url, post.body_markdown)
            self.assertLessEqual(len(post.tags), 4)

        with tempfile.TemporaryDirectory() as tmp:
            draft_md = Path(tmp) / "draft-post.md"
            draft_md.write_text(
                '---\ntitle: "Draft"\ndescription: "WIP"\npubDate: 2026-12-22\ndraft: true # work in progress\n---\nBody\n',
                encoding="utf-8",
            )
            self.assertIsNone(sync_profiles.parse_blog_post(draft_md))

    def test_readme_links_post_requires_exact_slug_boundary(self) -> None:
        readme = (
            "Read [post](https://www.kleinbem.dev/blog/mesh-distill-plugin-orin-nano)."
        )
        self.assertTrue(
            sync_profiles._readme_links_post(readme, "mesh-distill-plugin-orin-nano")
        )
        self.assertFalse(sync_profiles._readme_links_post(readme, "mesh-distill"))
        self.assertFalse(
            sync_profiles._readme_links_post(
                "https://evil.example/blog/mesh-distill", "mesh-distill"
            )
        )

    def test_load_ssot_reads_typescript_modules(self) -> None:
        ssot = sync_profiles.load_ssot(REPO_ROOT)
        self.assertEqual(ssot.github_login, "kleinbem")
        self.assertEqual(ssot.twitter_username, "kleinbem")
        self.assertEqual(len(ssot.desired_github_socials), 4)

    def test_load_ssot_reads_github_copy_from_brand_ts(self) -> None:
        ssot = sync_profiles.load_ssot(REPO_ROOT)
        self.assertEqual(ssot.github_company, "@kleinbem-dev")
        self.assertIn("Mesh-LLM & Nixpkgs maintainer", ssot.github_bio)
        self.assertLessEqual(len(ssot.github_bio), 160)

    def test_report_platform_ids_exist_in_brand_ts(self) -> None:
        brand_uri = (REPO_ROOT / "src" / "lib" / "data" / "brand.ts").as_uri()
        proc = subprocess.run(
            [
                "node",
                "--experimental-strip-types",
                "--input-type=module",
                "-e",
                (
                    f"import {{ brandPlatforms }} from {json.dumps(brand_uri)};"
                    "console.log(JSON.stringify(brandPlatforms.map((p) => p.id)));"
                ),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        brand_ids = set(json.loads(proc.stdout))
        report_ids = {p.value for p in sync_profiles.Platform} - {"readme"}
        self.assertLessEqual(report_ids, brand_ids)

    def test_report_groups_findings_and_takes_the_worst_status(self) -> None:
        platform, status = sync_profiles.Platform, sync_profiles.Status
        report = sync_profiles.Report()
        with contextlib.redirect_stdout(io.StringIO()) as out:
            report.add(platform.DEVTO, status.SKIPPED, "syndication skipped")
            report.add(platform.GITHUB, status.OK, "fields match")
            report.add(platform.DEVTO, status.MANUAL, "bio missing")
            report.add(platform.GITHUB, status.UPDATED, "socials")
        self.assertEqual(
            out.getvalue().splitlines()[0], "[devto] SKIPPED: syndication skipped"
        )

        payload = sync_profiles.build_report_payload(
            report.findings,
            overall="drift",
            applied=True,
            generated_at=datetime(2026, 12, 29, 9, 0, tzinfo=UTC),
            run_url=None,
        )
        self.assertEqual(payload["schema"], 1)
        self.assertEqual(payload["generated_at"], "2026-12-29T09:00:00+00:00")
        self.assertEqual(
            [(p["id"], p["status"]) for p in payload["platforms"]],
            [("devto", "manual"), ("github", "updated")],
        )
        self.assertEqual(
            payload["platforms"][0]["findings"][1],
            {"status": "manual", "message": "bio missing"},
        )
        self.assertEqual([p["omitted"] for p in payload["platforms"]], [0, 0])

    def test_a_large_report_fits_the_endpoint_and_keeps_what_matters(self) -> None:
        platform, status = sync_profiles.Platform, sync_profiles.Status
        findings = [
            sync_profiles.Finding(
                platform.HUGGING_FACE,
                status.OK,
                f"model:kleinbem/repo-{index} already links the engineering blog " * 2,
            )
            for index in range(4700)
        ]
        findings[17] = sync_profiles.Finding(
            platform.HUGGING_FACE, status.DRIFT, "model:kleinbem/a lacks the link"
        )
        findings[4000] = sync_profiles.Finding(
            platform.HUGGING_FACE, status.ERROR, "model:kleinbem/b: HTTP 500"
        )
        findings.append(
            sync_profiles.Finding(platform.GITHUB, status.OK, "fields match")
        )

        text = sync_profiles.render_report(
            findings,
            overall="error",
            applied=False,
            generated_at=datetime(2026, 12, 29, 9, 0, tzinfo=UTC),
            run_url=None,
        )
        self.assertLessEqual(len(text.encode("utf-8")), sync_profiles.MAX_REPORT_BYTES)
        hf, github = json.loads(text)["platforms"]
        self.assertEqual((hf["id"], hf["status"]), ("huggingface", "error"))
        self.assertEqual(hf["omitted"] + len(hf["findings"]), 4700)
        self.assertGreater(hf["omitted"], 0)
        # The two that need attention survive, in the order they were found.
        self.assertEqual(
            [f["message"] for f in hf["findings"] if f["status"] != "ok"],
            ["model:kleinbem/a lacks the link", "model:kleinbem/b: HTTP 500"],
        )
        self.assertEqual((github["omitted"], len(github["findings"])), (0, 1))

    def test_one_huge_message_does_not_cost_the_other_findings(self) -> None:
        platform, status = sync_profiles.Platform, sync_profiles.Status
        findings = [
            sync_profiles.Finding(platform.GITHUB, status.ERROR, "x" * 300_000),
            sync_profiles.Finding(platform.GITHUB, status.DRIFT, "bio differs"),
            sync_profiles.Finding(platform.DEVTO, status.MANUAL, "bio missing"),
        ]
        text = sync_profiles.render_report(
            findings,
            overall="error",
            applied=False,
            generated_at=datetime(2026, 12, 29, 9, 0, tzinfo=UTC),
            run_url=None,
        )
        github, devto = json.loads(text)["platforms"]
        self.assertEqual((github["omitted"], devto["omitted"]), (0, 0))
        self.assertEqual(len(github["findings"][0]["message"]), 2000)
        self.assertEqual(github["findings"][1]["message"], "bio differs")

    def test_a_report_shrinks_to_statuses_before_it_gives_up(self) -> None:
        platform, status = sync_profiles.Platform, sync_profiles.Status
        findings = [
            sync_profiles.Finding(platform.GITHUB, status.DRIFT, "x" * 400)
            for _ in range(3)
        ]
        when = datetime(2026, 12, 29, 9, 0, tzinfo=UTC)
        text = sync_profiles.render_report(
            findings,
            overall="drift",
            applied=False,
            generated_at=when,
            run_url=None,
            max_bytes=400,
        )
        (github,) = json.loads(text)["platforms"]
        self.assertEqual(
            (github["status"], github["omitted"], github["findings"]), ("drift", 3, [])
        )
        with self.assertRaisesRegex(ValueError, "does not fit in 50 bytes"):
            sync_profiles.render_report(
                findings,
                overall="drift",
                applied=False,
                generated_at=when,
                run_url=None,
                max_bytes=50,
            )

    def test_worst_status_orders_error_over_drift_over_manual(self) -> None:
        status = sync_profiles.Status
        self.assertIs(
            sync_profiles.worst_status([status.MANUAL, status.ERROR, status.DRIFT]),
            status.ERROR,
        )
        self.assertIs(
            sync_profiles.worst_status([status.MANUAL, status.DRIFT, status.OK]),
            status.DRIFT,
        )
        self.assertIs(
            sync_profiles.worst_status([status.SKIPPED, status.OK]), status.OK
        )

    def test_report_payload_rejects_a_naive_timestamp(self) -> None:
        with self.assertRaisesRegex(ValueError, "timezone-aware"):
            sync_profiles.build_report_payload(
                (),
                overall="clean",
                applied=False,
                generated_at=datetime(2026, 12, 29, 9, 0),
                run_url=None,
            )

    def test_public_profile_findings_cover_ok_manual_and_malformed(self) -> None:
        status = sync_profiles.Status
        ok_devto = {"summary": "Bio", "website_url": "https://www.kleinbem.dev"}
        self.assertIs(sync_profiles.devto_profile_finding(ok_devto)[0], status.OK)
        self.assertIs(
            sync_profiles.devto_profile_finding({"summary": "", "website_url": None})[
                0
            ],
            status.MANUAL,
        )
        self.assertIs(
            sync_profiles.devto_profile_finding(
                {"summary": "Bio", "website_url": "https://example.org"}
            )[0],
            status.MANUAL,
        )
        # A response of another shape is an error, not a silently missing platform.
        self.assertIs(sync_profiles.devto_profile_finding([])[0], status.ERROR)

        visible = {"user": {"profile_hidden": False}}
        hidden = {"user": {"profile_hidden": True}}
        self.assertIs(sync_profiles.discourse_profile_finding(visible)[0], status.OK)
        self.assertIs(sync_profiles.discourse_profile_finding(hidden)[0], status.MANUAL)
        self.assertIs(
            sync_profiles.discourse_profile_finding({"user": None})[0], status.ERROR
        )
        self.assertIs(sync_profiles.discourse_profile_finding("nope")[0], status.ERROR)

    def test_json_report_creates_missing_parent_directories(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "out" / "nested" / "report.json"
            sync_profiles.write_json_report(
                target, (), sync_profiles.SyncResult(drift=1), applied=False
            )
            payload = json.loads(target.read_text(encoding="utf-8"))
        self.assertEqual(payload["overall"], "drift")
        self.assertEqual(payload["platforms"], [])

    def test_json_report_that_cannot_be_written_is_a_reported_error(self) -> None:
        clean = sync_profiles.SyncResult()
        network_steps = (
            "sync_github",
            "sync_huggingface_cards",
            "check_profile_readmes",
            "check_public_web_profiles",
        )
        out = io.StringIO()
        with contextlib.ExitStack() as stack, tempfile.TemporaryDirectory() as tmp:
            for name in network_steps:
                stack.enter_context(
                    mock.patch.object(sync_profiles, name, return_value=clean)
                )
            stack.enter_context(contextlib.redirect_stdout(out))
            # A file where a directory is needed: the write must fail.
            blocker = Path(tmp) / "file"
            blocker.write_text("", encoding="utf-8")
            code = sync_profiles.main(["--json-report", str(blocker / "report.json")])
        self.assertEqual(code, 1)
        self.assertIn("[report] ERROR: cannot write", out.getvalue())

    def test_actions_run_url_needs_all_three_variables(self) -> None:
        env = {
            "GITHUB_SERVER_URL": "https://github.com",
            "GITHUB_REPOSITORY": "kleinbem/kleinbem-site",
            "GITHUB_RUN_ID": "42",
        }
        self.assertEqual(
            sync_profiles.actions_run_url(env),
            "https://github.com/kleinbem/kleinbem-site/actions/runs/42",
        )
        del env["GITHUB_RUN_ID"]
        self.assertIsNone(sync_profiles.actions_run_url(env))

    def test_build_hf_commit_ndjson_encodes_parent_and_base64(self) -> None:
        raw = sync_profiles._build_hf_commit_ndjson(
            summary="docs: add backlink",
            parent_commit="a" * 40,
            path_in_repo="README.md",
            content_text="# Title\n",
        ).decode("utf-8")
        lines = raw.strip().splitlines()
        self.assertEqual(len(lines), 2)
        hdr = json.loads(lines[0])
        op = json.loads(lines[1])
        self.assertEqual(hdr["value"]["parentCommit"], "a" * 40)
        self.assertEqual(op["value"]["path"], "README.md")
        self.assertEqual(op["value"]["encoding"], "base64")


class BuildCvTests(unittest.TestCase):
    def test_build_cv_skip_pdf_uses_public_defaults_when_no_private_config(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "out"
            missing_cfg = Path(tmp) / "does-not-exist.json"
            outputs = build_cv.build_all(
                REPO_ROOT, out_dir, private_config=missing_cfg, skip_pdf=True
            )
            names = [p.name for p in outputs]
            self.assertEqual(
                names,
                [
                    "Martin_Kleinberger_CV_2026_ATS.docx",
                    "Martin_Kleinberger_CV_2026_ATS.txt",
                ],
            )
            txt = (out_dir / "Martin_Kleinberger_CV_2026_ATS.txt").read_text(
                encoding="utf-8"
            )
            self.assertIn("Martin Kleinberger", txt)
            self.assertIn("Mesh-LLM and Nixpkgs maintainer", txt)
            self.assertIn("nix-surveyor", txt)
            self.assertIn("Advanced Software Engineering", txt)
            self.assertNotIn("+353", txt)

            with zipfile.ZipFile(out_dir / "Martin_Kleinberger_CV_2026_ATS.docx") as zf:
                xml = zf.read("word/document.xml").decode("utf-8")
                self.assertIn("Principal Systems &amp; AI Infrastructure Engineer", xml)

    def test_private_contact_overlay_renders_phone(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "private.json"
            cfg.write_text(
                json.dumps(
                    {
                        "location": "Co. Cork, Ireland",
                        "phone": "+353 00 000 0000",
                        "references": "Available on request",
                    }
                ),
                encoding="utf-8",
            )
            out_dir = Path(tmp) / "out"
            build_cv.build_all(REPO_ROOT, out_dir, private_config=cfg, skip_pdf=True)
            txt = (out_dir / "Martin_Kleinberger_CV_2026_ATS.txt").read_text(
                encoding="utf-8"
            )
            self.assertIn("+353 00 000 0000", txt)


if __name__ == "__main__":
    unittest.main()
