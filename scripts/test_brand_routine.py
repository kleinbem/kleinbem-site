"""Hermetic unit tests for scripts/brand_routine.py."""

from __future__ import annotations

import contextlib
import io
import json
import re
import subprocess
import sys
import tempfile
import unittest
from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import brand_routine  # noqa: E402
from brand_routine_lib import cv, writer  # noqa: E402
from brand_routine_lib.http import post_json  # noqa: E402
from brand_routine_lib.plan import (  # noqa: E402
    Release,
    Subject,
    blog_subject,
    build_digest,
    launch_release,
    open_channels,
    recent_posts,
    release_subject,
    report_is_old,
    unsupported_claims,
    with_gap,
)
from brand_routine_lib.studio import Studio, StudioError  # noqa: E402
from sync_profiles_lib.models import BlogPostMeta  # noqa: E402
from sync_profiles_lib.ssot import load_published_posts  # noqa: E402

TODAY = date(2026, 12, 28)
NOW = datetime(2026, 12, 28, 9, tzinfo=UTC)
REPO_LINK = "https://github.com/kleinbem/demo"


def make_post(slug: str = "demo", published: date | None = TODAY) -> BlogPostMeta:
    return BlogPostMeta(
        slug=slug,
        title="Demo on 8 GB",
        description="It runs.",
        canonical_url=f"https://www.kleinbem.dev/blog/{slug}",
        tags=("ai",),
        body_markdown=(
            f"Runs at 1,234.5 tok/s, see [code]({REPO_LINK}). "
            "Compared with https://github.com/someone/else."
        ),
        published=published,
    )


def make_release(tag: str, day: date = TODAY, *, prerelease: bool = False) -> Release:
    return Release("kleinbem/demo", tag, day, "notes", prerelease)


class PlanTests(unittest.TestCase):
    def test_real_posts_have_a_date(self) -> None:
        posts = load_published_posts(brand_routine.REPO_ROOT)
        self.assertTrue(posts)
        self.assertEqual([p.slug for p in posts if p.published is None], [])

    def test_recent_posts_keeps_the_window_and_drops_future_and_undated(self) -> None:
        posts = [
            make_post("edge", TODAY - timedelta(days=21)),
            make_post("old", TODAY - timedelta(days=22)),
            make_post("future", TODAY + timedelta(days=1)),
            make_post("undated", None),
        ]
        self.assertEqual([p.slug for p in recent_posts(posts, TODAY)], ["edge"])

    def test_launch_release_takes_the_newest_feature_release(self) -> None:
        releases = [
            make_release("v0.8.1"),
            make_release("v0.8.0", TODAY - timedelta(days=2)),
            make_release("v0.7.0", TODAY - timedelta(days=3)),
            make_release("v0.9.0", prerelease=True),
            make_release("nightly"),
        ]
        chosen = launch_release(releases, TODAY)
        self.assertEqual(chosen and chosen.tag, "v0.8.0")
        self.assertIsNone(
            launch_release([make_release("v1.0.0", TODAY - timedelta(days=30))], TODAY)
        )

    def test_blog_subject_links_the_site_only_when_promoted(self) -> None:
        quiet = blog_subject(make_post(), site_promotion=False)
        self.assertEqual(quiet.links, (REPO_LINK,))
        self.assertEqual(
            quiet.sources, ("https://www.kleinbem.dev/blog/demo", REPO_LINK)
        )
        loud = blog_subject(make_post(), site_promotion=True)
        self.assertIn("https://www.kleinbem.dev/blog/demo", loud.links)

    def test_open_channels_skips_filed_ones(self) -> None:
        subject = release_subject(make_release("v1.0.0"), "readme")
        self.assertEqual(open_channels(subject, set()), ("x", "discord"))
        self.assertEqual(
            open_channels(subject, {(subject.origin, "x"), ("blog:demo", "discord")}),
            ("discord",),
        )

    def test_unsupported_claims_finds_new_numbers_and_foreign_links(self) -> None:
        subject = blog_subject(make_post(), site_promotion=False)
        self.assertEqual(
            unsupported_claims(f"1234.5 tok/s on 8 GB: {REPO_LINK}.", subject), []
        )
        self.assertEqual(
            unsupported_claims(
                "99 tok/s https://evil.example/x https://www.kleinbem.dev/blog/demo",
                subject,
            ),
            [
                "https://evil.example/x",
                "https://www.kleinbem.dev/blog/demo",
                "99",
            ],
        )
        self.assertEqual(unsupported_claims("[GAP: speed on 16 GB]", subject), [])
        self.assertEqual(
            unsupported_claims(
                "github.com/kleinbem/demo, plan.py and llama.cpp, not other.com/new2.",
                subject,
            ),
            ["other.com/new2"],
        )

    def test_with_gap_makes_one_marker_the_studio_can_read(self) -> None:
        self.assertEqual(with_gap("text", []), "text")
        self.assertRegex(with_gap("text", ["99", "a]b"]), r"\[GAP: [^\[\]]*99, a b\]$")

    def test_report_is_old(self) -> None:
        self.assertTrue(report_is_old(None, NOW))
        self.assertFalse(report_is_old("2026-12-21T08:10:00+00:00", NOW))
        self.assertTrue(report_is_old("2026-12-14T08:10:00.000Z", NOW))
        self.assertFalse(report_is_old("2026-12-21T08:10:00", NOW))

    def test_digest_numbers_items_and_is_empty_when_all_is_well(self) -> None:
        def digest(**changes: object):
            fields: dict[str, object] = {
                "queue": [],
                "channel_labels": {"x": "X"},
                "stale_copy": [],
                "drifting": [],
                "cv_note": None,
                "problems": [],
            }
            return build_digest(**(fields | changes))  # type: ignore[arg-type]

        self.assertFalse(digest())
        full = digest(
            queue=[
                {"id": 7, "status": "draft", "channel": "x", "title": "Demo"},
                {"id": 8, "status": "draft", "channel": "new", "title": "Demo"},
                {"id": 5, "status": "approved", "channel": "x", "title": "Demo"},
            ],
            stale_copy=["LinkedIn"],
            problems=["CV: no"],
        )
        self.assertEqual(full.title, "Brand: 3 things need you")
        self.assertEqual(
            full.text,
            "1. review #7 X, #8 new: Demo\n2. post #5 X: Demo\n"
            "3. paste again, the copy changed: LinkedIn\n\nProblems:\n- CV: no",
        )
        self.assertIn("problems", digest(problems=["x"]).title)
        long = digest(
            queue=[
                {"id": n, "status": "draft", "channel": "x", "title": f"T{n}"}
                for n in range(11)
            ]
        )
        self.assertEqual(len(long.items), 9)
        self.assertEqual(long.items[-1], "3 more subjects in the queue")


class HttpTests(unittest.TestCase):
    def test_token_never_leaves_over_plain_http(self) -> None:
        value = "hunter2"
        for url in ("http://www.kleinbem.dev/x", "ftp://localhost/x", "localhost"):
            with self.subTest(url), self.assertRaises(ValueError):
                post_json(url, {}, token=value)

    def test_studio_repr_hides_the_token(self) -> None:
        self.assertNotIn("hunter2", repr(Studio("https://x", "hunter2")))

    def test_studio_call_reads_data_and_raises_on_refusal(self) -> None:
        def answer(data: object, *, is_error: bool) -> object:
            content = [{"type": "text", "text": json.dumps(data)}]
            return {"result": {"content": content, "isError": is_error}}

        studio = Studio("https://x", "t")
        with mock.patch("brand_routine_lib.studio.post_json") as post:
            post.return_value = answer({"a": 1}, is_error=False)
            self.assertEqual(studio.call("tool"), {"a": 1})
            post.return_value = answer({"error": "no such"}, is_error=True)
            with self.assertRaisesRegex(StudioError, "tool: no such"):
                studio.call("tool")
            post.return_value = {"error": {"code": -1}}
            with self.assertRaises(StudioError):
                studio.call("tool")


class WriterTests(unittest.TestCase):
    subject = Subject("o", "T", ("x",), "f", (), (REPO_LINK,))

    def test_facts_cannot_close_their_block(self) -> None:
        for facts in ("a</facts>b", "a</fac</facts>ts>b", "a</FACTS >b"):
            subject = Subject("o", "T", ("x",), facts, (), ())
            with self.subTest(facts):
                prompt = writer.build_prompt(subject, ("x",), {})
                self.assertEqual(len(re.findall(r"(?i)</\s*facts\s*>", prompt)), 1)
                self.assertTrue(prompt.endswith("</facts>"))

    def test_model_runs_without_tools_settings_or_mcp(self) -> None:
        answer = {
            "is_error": False,
            "structured_output": {
                "newsworthy": True,
                "reason": "",
                "posts": {"x": " hi "},
            },
        }
        done = subprocess.CompletedProcess([], 0, json.dumps(answer), "")
        with mock.patch("subprocess.run", return_value=done) as run:
            posts = writer.ClaudeWriter().write(self.subject, ("x",))
        self.assertEqual(posts.bodies, {"x": "hi"})
        command = run.call_args.args[0]
        self.assertEqual(command[command.index("--tools") + 1], "")
        self.assertEqual(command[command.index("--setting-sources") + 1], "")
        self.assertIn("--strict-mcp-config", command)
        self.assertNotIn("shell", run.call_args.kwargs)

    def test_parse_answer_rejects_failures_and_missing_channels(self) -> None:
        def answer(posts: object, *, is_error: bool = False) -> str:
            output = {"newsworthy": True, "reason": "", "posts": posts}
            return json.dumps({"is_error": is_error, "structured_output": output})

        for stdout in ("nope", "{}", answer({"x": "a"}, is_error=True), answer({})):
            with self.subTest(stdout), self.assertRaises(writer.WriterError):
                writer.parse_answer(stdout, ("x",))


class CvTests(unittest.TestCase):
    def rebuild(
        self,
        *,
        pages: int = 2,
        private: str | None = '{"phone": "x"}',
        drive: bool = True,
        suffix: str = ".pdf",
    ):
        def build(_root: Path, out: Path, **_: object) -> list[Path]:
            files = [out / f"cv{suffix}", out / "cv.txt"]
            for path in files:
                path.write_text("new", encoding="utf-8")
            return files

        with tempfile.TemporaryDirectory() as tmp:
            config, folder = Path(tmp) / "private.json", Path(tmp) / "drive"
            if private is not None:
                config.write_text(private, encoding="utf-8")
            if drive:
                folder.mkdir()
                (folder / "cv.pdf").write_text("old", encoding="utf-8")
            with (
                mock.patch.object(cv, "build_all", side_effect=build),
                mock.patch.object(cv, "page_count", return_value=pages),
            ):
                try:
                    cv.rebuild(Path(tmp), config, folder)
                except cv.CvError as exc:
                    error = str(exc)
                else:
                    error = None
            copy = folder / "cv.pdf"
            return error, copy.read_text(encoding="utf-8") if copy.exists() else None

    def test_replaces_the_copies_only_when_every_check_passes(self) -> None:
        self.assertEqual(self.rebuild(), (None, "new"))
        for case, expected in (
            ({"pages": 3}, "3 pages"),
            ({"private": None}, "is missing"),
            ({"private": '{"phone": " "}'}, "no phone number"),
            ({"suffix": ".odt"}, "no PDF"),
        ):
            with self.subTest(case):
                error, copy = self.rebuild(**case)
                self.assertIn(expected, error or "")
                self.assertEqual(copy, "old")

    def test_does_not_create_the_drive_folder(self) -> None:
        error, copy = self.rebuild(drive=False)
        self.assertIn("not mounted", error or "")
        self.assertIsNone(copy)


class FakeStudio:
    """The Studio's tools over a list, close enough for the routine's flow."""

    base_url = "https://studio.example"

    def __init__(self, allowed: Sequence[str] = ("file-drafts",)) -> None:
        self.allowed = list(allowed)
        self.drafts: list[dict[str, object]] = []
        self.calls: list[str] = []
        self.issues: list[dict[str, str]] = []
        self.cv_stale = False

    def call(self, tool: str, **arguments: object) -> dict[str, object]:
        self.calls.append(tool)
        if tool == "studio_status":
            return {
                "sync": {"report": {"generatedAt": NOW.isoformat(), "platforms": []}},
                "checklist": [{"name": "LinkedIn", "state": "done"}],
                "channels": {"x": {"label": "X"}},
                "drafts": {"queue": self.drafts},
                "cv": {"stale": self.cv_stale, "ssotHash": "0" * 64},
                "settings": {"autoActions": self.allowed, "sitePromotion": False},
            }
        if tool == "studio_list_drafts":
            return {"drafts": self.drafts}
        if tool == "studio_file_draft":
            draft = {"id": len(self.drafts) + 1, "revision": 1, "status": "draft"}
            self.drafts.append(draft | arguments)
            return {"draft": draft, "created": True, "issues": self.issues}
        if tool == "studio_update_draft":
            draft = self.drafts[arguments["id"] - 1]  # type: ignore[operator]
            assert draft["revision"] == arguments["revision"]
            draft["body"] = arguments["body"]
            return {"draft": draft, "issues": []}
        raise AssertionError(tool)


class FakeWriter:
    def __init__(self, *answers: Mapping[str, str] | str | Exception) -> None:
        self.answers = list(answers)
        self.asked: list[tuple[str, tuple[str, ...], object]] = []

    def write(self, subject, channels, corrections=None) -> writer.Posts:
        self.asked.append((subject.origin, tuple(channels), corrections))
        match self.answers.pop(0):
            case Exception() as failure:
                raise failure
            case str(reason):
                return writer.Posts({}, reason)
            case bodies:
                return writer.Posts(bodies)


class RunTests(unittest.TestCase):
    def run_routine(self, studio, author, *, subjects=None, dry_run=False):
        problems = brand_routine.Problems()
        subject = Subject("blog:a", "A", ("x",), "8 GB", (REPO_LINK,), (REPO_LINK,))
        with (
            mock.patch.object(
                brand_routine, "find_subjects", return_value=subjects or [subject]
            ),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            digest = brand_routine.run(
                studio, author, now=NOW, dry_run=dry_run, problems=problems
            )
        return digest, problems.messages

    def test_files_once_and_a_second_run_writes_nothing(self) -> None:
        studio, author = FakeStudio(), FakeWriter({"x": "Runs on 8 GB"})
        digest, problems = self.run_routine(studio, author)
        self.assertEqual(problems, [])
        self.assertEqual(digest.text, "1. review #1 X: A")
        self.run_routine(studio, author)
        self.assertEqual(len(studio.drafts), 1)
        self.assertEqual(len(author.asked), 1)

    def test_nothing_is_filed_without_the_switch_or_in_a_dry_run(self) -> None:
        for studio, dry_run in ((FakeStudio(()), False), (FakeStudio(), True)):
            with self.subTest(dry_run=dry_run):
                self.run_routine(studio, FakeWriter(), dry_run=dry_run)
                self.assertEqual(studio.drafts, [])

    def test_invented_number_is_corrected_once_or_left_as_a_gap(self) -> None:
        fixed, stubborn = FakeStudio(), FakeStudio()
        author = FakeWriter({"x": "99 tok/s"}, {"x": "8 GB"})
        self.run_routine(fixed, author)
        self.assertEqual(fixed.drafts[0]["body"], "8 GB")
        self.assertIn("99", str(author.asked[1][2]))
        self.run_routine(stubborn, FakeWriter({"x": "99 tok/s"}, {"x": "98 tok/s"}))
        self.assertIn("[GAP:", str(stubborn.drafts[0]["body"]))

    def test_failed_correction_leaves_the_marked_draft(self) -> None:
        studio = FakeStudio()
        author = FakeWriter({"x": "99 tok/s"}, writer.WriterError("down"))
        digest, problems = self.run_routine(studio, author)
        self.assertIn("[GAP:", str(studio.drafts[0]["body"]))
        self.assertEqual(problems, ["blog:a: down"])
        self.assertIn("Problems:\n- blog:a: down", digest.text)

    def test_lint_errors_go_back_to_the_writer_but_gaps_do_not(self) -> None:
        studio = FakeStudio()
        studio.issues = [
            {"code": "too-long", "severity": "error", "message": "X post 1 is 300"},
            {"code": "gap", "severity": "error", "message": "open gap"},
            {"code": "site-link", "severity": "warning", "message": "a warning"},
        ]
        author = FakeWriter({"x": "long"}, {"x": "short"})
        self.run_routine(studio, author)
        self.assertEqual(author.asked[1][2], {"x": ("long", ["X post 1 is 300"])})

    def test_one_failing_subject_does_not_stop_the_next(self) -> None:
        subjects = [
            Subject(f"blog:{name}", name, ("x",), "", (), ()) for name in "abcd"
        ]
        author = FakeWriter(
            writer.WriterError("down"), "only CI", {"x": "c"}, {"x": "d"}
        )
        studio = FakeStudio()
        _, problems = self.run_routine(studio, author, subjects=subjects)
        self.assertEqual(problems, ["blog:a: down"])
        self.assertEqual([d["origin"] for d in studio.drafts], ["blog:c", "blog:d"])
        self.assertEqual(
            [origin for origin, _, _ in author.asked],
            ["blog:a", "blog:b", "blog:c", "blog:d"],
        )

    def test_a_run_files_for_a_limited_number_of_subjects(self) -> None:
        subjects = [
            Subject(f"blog:{number}", "T", ("x",), "", (), ()) for number in range(5)
        ]
        studio = FakeStudio()
        author = FakeWriter(*[{"x": "text"}] * 5)
        self.run_routine(studio, author, subjects=subjects)
        self.assertEqual(len(studio.drafts), brand_routine.MAX_SUBJECTS)

    def test_refused_correction_is_a_problem(self) -> None:
        author = FakeWriter({"x": "99 tok/s"}, "nothing to say")
        _, problems = self.run_routine(FakeStudio(), author)
        self.assertEqual(problems, ["blog:a: no correction: nothing to say"])

    def test_failed_discovery_still_rebuilds_the_cv(self) -> None:
        studio = FakeStudio(("file-drafts", "cv-rebuild"))
        studio.cv_stale = True
        with (
            mock.patch.object(brand_routine, "filed_drafts", side_effect=KeyError("a")),
            mock.patch.object(brand_routine, "rebuild_cv", return_value="CV done"),
        ):
            digest, problems = self.run_routine(studio, FakeWriter())
        self.assertEqual(len(problems), 1)
        self.assertEqual(digest.items, ("CV done",))

    def test_profile_check_without_a_report_says_why(self) -> None:
        done = subprocess.CompletedProcess([], 3, "", "node: not found")
        with (
            mock.patch("subprocess.run", return_value=done),
            self.assertRaisesRegex(OSError, "exited 3: node: not found"),
        ):
            brand_routine.check_profiles(Studio("https://x", "t"))

    def test_missing_ntfy_topic_is_a_problem(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            token = Path(tmp) / "token"
            token.write_text("x", encoding="utf-8")
            with (
                mock.patch.object(brand_routine, "run") as run,
                contextlib.redirect_stdout(io.StringIO()),
                contextlib.redirect_stderr(io.StringIO()) as err,
            ):
                run.return_value = brand_routine.Digest((), ())
                code = brand_routine.main(
                    ["--token-file", str(token), "--ntfy-topic-file", f"{tmp}/no"]
                )
        self.assertEqual(code, 1)
        self.assertIn("no topic", err.getvalue())

    def test_main_reports_an_unreachable_studio_and_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            token, topic = Path(tmp) / "token", Path(tmp) / "topic"
            token.write_text("secret-token\n", encoding="utf-8")
            topic.write_text("agents-x\n", encoding="utf-8")
            out = io.StringIO()
            with (
                mock.patch(
                    "brand_routine_lib.studio.post_json",
                    side_effect=OSError("HTTP 503"),
                ),
                mock.patch.object(brand_routine, "post_json") as ntfy,
                contextlib.redirect_stdout(out),
            ):
                code = brand_routine.main(
                    ["--token-file", str(token), "--ntfy-topic-file", str(topic)]
                )
        self.assertEqual(code, 1)
        self.assertIn("HTTP 503", ntfy.call_args.args[1]["message"])
        self.assertNotIn("secret-token", out.getvalue())


if __name__ == "__main__":
    unittest.main()
