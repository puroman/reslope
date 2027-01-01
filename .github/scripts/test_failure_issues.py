import unittest
from unittest.mock import Mock

import failure_issues as reporter


RUN = dict(id=123, run_attempt=2, name="Check", event="push", conclusion="failure",
           head_branch="main", head_sha="a" * 40, html_url="https://example.org/run")
JOB = dict(name="unit", id=42, conclusion="failure", html_url="https://example.org/job")


class FailureTests(unittest.TestCase):
    def test_only_failed_pushes(self):
        self.assertTrue(reporter.eligible(RUN))
        self.assertFalse(reporter.eligible(dict(RUN, head_branch="dev")))
        for change in [dict(event="pull_request"), dict(event="pull_request_target"),
                       dict(event="workflow_dispatch"), dict(head_branch="topic"),
                       dict(conclusion="success"), dict(conclusion="cancelled"),
                       dict(name="Other")]:
            self.assertFalse(reporter.eligible(dict(RUN, **change)))

    def test_titles(self):
        logs = """2026-12-31T15:14:01.1234567Z \033[31m(fail) saves a file [2.12ms]\033[0m
(fail) saves a file
 FAIL  test/a.test.ts > reader > goes back
 FAIL  test/b.test.ts
 FAIL  Tests failed. Watching for file changes...
"""
        self.assertEqual(set(reporter.titles(logs)), {"saves a file", "reader > goes back"})

    def report(self, logs, issues=()):
        api = Mock()
        api.jobs.return_value = [JOB, dict(JOB, id=43), dict(JOB, conclusion="success")]
        api.logs.return_value = logs
        api.issues.return_value = issues
        reporter.report(api, RUN)
        self.assertEqual(api.logs.call_count, 2)
        return api

    def test_one_per_title_and_no_raw_diagnostics(self):
        api = self.report("(fail) saves files\nFAIL test/a.test.ts > reads files\npassword=private")
        self.assertEqual(api.create.call_count, 2)
        for call in api.create.call_args_list:
            title, body, labels = call.args
            self.assertNotIn("private", body)
            self.assertIn(JOB["html_url"], body)
            self.assertIn(RUN["html_url"], body)
            self.assertEqual(labels, ["bug", "area:ci", "needs-triage"])

    def test_ci_pass_only_reports_named_tests(self):
        api = Mock()
        api.jobs.return_value = [JOB, dict(JOB, id=44, name="ci-pass")]
        api.logs.side_effect = ["(fail) saves files", "unit ended with failure"]
        api.issues.return_value = []
        reporter.report(api, RUN)
        api.create.assert_called_once()
        self.assertEqual(api.create.call_args.args[0], "Test failed: saves files")

        api.reset_mock()
        api.jobs.return_value = [dict(JOB, name="ci-pass")]
        api.logs.side_effect = ["(fail) verifies the summary"]
        reporter.report(api, RUN)
        api.create.assert_called_once()
        self.assertEqual(api.create.call_args.args[0], "Test failed: verifies the summary")

    def test_job_fallback(self):
        title, body, _ = self.report("error: private\n##[error]Process completed with exit code 1.").create.call_args.args
        self.assertIn("Process completed with exit code 1.", body)
        self.assertIn("Check", title)
        self.assertIn("unit", title)
        self.assertNotIn("private", body)

    def test_closed_then_open(self):
        logs = "(fail) saves files"
        title, body, _ = self.report(logs).create.call_args.args
        old = dict(number=12, state="closed", title=title, body=body, labels=[])
        api = self.report(logs, [old])
        self.assertIn("#12", api.create.call_args.args[1])
        api = self.report(logs, [old, dict(old, state="open", number=13)])
        api.create.assert_not_called()
        api.comment.assert_called_once()
        number, comment = api.comment.call_args.args
        self.assertEqual(number, 13)
        self.assertIn(RUN["html_url"], comment)

    def test_existing_manual_flake(self):
        issue = dict(number=15, state="open", title="Reader sometimes fails",
                     body='Test "goes back" failed once.', labels=[{"name": "test-flake"}])
        api = self.report("FAIL test/a.test.ts > reader > goes back", [issue])
        api.create.assert_not_called()
        api.comment.assert_called_once()

    def test_closed_flake_keeps_its_type(self):
        issue = dict(number=21, state="closed", title="Flaky test", body="`goes back`",
                     labels=[{"name": "test-flake"}])
        api = self.report("(fail) goes back", [issue])
        _, body, labels = api.create.call_args.args
        self.assertIn("#21", body)
        self.assertEqual(labels, ["test-flake", "area:ci", "needs-triage"])

    def test_truncated_titles_still_have_distinct_markers(self):
        prefix = "long name " * 20
        first = self.report("(fail) " + prefix + "one").create.call_args.args
        issue = dict(number=30, state="open", title=first[0], body=first[1], labels=[])
        api = self.report("(fail) " + prefix + "two", [issue])
        api.create.assert_called_once()

    def test_sensitive_title(self):
        api = self.report("(fail) reads token=private from https://example.org/private")
        self.assertNotIn("private", str(api.create.call_args))
