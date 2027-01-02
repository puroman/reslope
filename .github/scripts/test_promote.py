import base64
import json
import subprocess
import unittest
from unittest.mock import call, patch

import promote


PR_RUN = dict(event="pull_request", display_title="PR #7 into main",
              head_repository=dict(full_name="puroman/reslope"))


class PromotionTests(unittest.TestCase):
    def setUp(self):
        self.pr = dict(number=7, head=dict(sha="abc"), auto_merge=None)
        self.runs = {}
        self.jobs = []
        self.pulls = [self.pr]
        self.ahead = 1
        self.files = {
            "package.json": dict(version="1.2.3"),
            "cli/package.json": dict(version="1.2.3", name="cli", mcpName="server"),
            "server.json": dict(version="1.2.3", name="server", packages=[dict(version="1.2.3", identifier="cli")]),
        }

        def api(path, *args):
            if path.startswith("contents/"):
                self.assertTrue(path.endswith("?ref=abc"))
                file = self.files[path.removeprefix("contents/").removesuffix("?ref=abc")]
                return dict(content=base64.b64encode(json.dumps(file).encode()).decode())
            if path.startswith("compare/"):
                return dict(ahead_by=self.ahead)
            if path.startswith("pulls?"):
                return self.pulls
            if path == "pulls":
                return self.pr
            if path == "branches/dev":
                return dict(commit=dict(sha="abc"))
            if path.startswith("actions/workflows/"):
                self.assertIn("branch=dev&head_sha=abc", path)
                return dict(workflow_runs=self.runs.get(path.split("/")[2].split(".")[0], []))
            if path == "actions/runs/8/jobs":
                return dict(jobs=self.jobs)
            self.fail(path)

        self.api = self.enterContext(patch.object(promote, "api", side_effect=api))
        self.gh = self.enterContext(patch.object(promote, "gh"))

    def test_version_drift_blocks_dispatch_and_merge(self):
        for field in [*self.files.values(), self.files["server.json"]["packages"][0]]:
            field["version"] = "1.2.4"
            with self.assertRaisesRegex(SystemExit, "differs from package.json"):
                promote.promote()
            field["version"] = "1.2.3"
            self.gh.assert_not_called()

    def test_no_changes(self):
        self.ahead = 0
        promote.promote()
        self.assertEqual(self.api.call_count, 1)
        self.gh.assert_not_called()

    def test_create_and_dispatch(self):
        self.pulls = []
        self.runs["check"] = [dict(event="push", status="completed"),
                              dict(PR_RUN,
                                   status="completed", conclusion="action_required")]
        promote.promote()
        self.assertEqual(self.api.call_args_list[2].args[:5], ("pulls", "-f", "base=main", "-f", "head=dev"))
        self.assertEqual(self.gh.call_args_list, [
            call("workflow", "run", name + ".yml", "--ref", "dev")
            for name in ("design", "desktop-postgres", "desktop-mac", "check")
        ] + [call("pr", "merge", "7", "--auto", "--merge", "--match-head-commit", "abc")])

    def test_existing_pr(self):
        self.pr["auto_merge"] = dict(merge_method="merge")
        for status in ("queued", "in_progress", "completed"):
            self.runs["check"] = [dict(PR_RUN,
                                       status=status, conclusion="failure", id=8)]
            self.jobs = [dict(name="ci-pass", status="completed", conclusion="failure")]
            promote.promote()
            self.gh.assert_not_called()

    def test_successful_dispatch(self):
        self.runs["check"] = [dict(event="workflow_dispatch", status="completed", conclusion="success", id=8)]
        self.jobs = [dict(name="ci-pass", status="completed", conclusion="success")]
        promote.promote()
        self.gh.assert_called_once_with("pr", "merge", "7", "--auto", "--merge", "--match-head-commit", "abc")

    def test_metadata_edit_and_partial_dispatch(self):
        self.runs["check"] = [dict(PR_RUN, display_title="Metadata only", status="completed", conclusion="success", id=8)]
        self.jobs = [dict(name="metadata-only", status="completed")]
        self.runs["design"] = [dict(event="workflow_dispatch", status="queued")]
        promote.promote()
        self.assertEqual([c.args[2] for c in self.gh.call_args_list[:-1]],
                         ["desktop-postgres.yml", "desktop-mac.yml", "check.yml"])

    def test_conflict(self):
        self.pr["mergeable"] = False
        with self.assertRaisesRegex(SystemExit, "Resolve conflicts"):
            promote.promote()
        self.gh.assert_not_called()

    def test_creation_denied(self):
        self.api.side_effect = [dict(ahead_by=1), [], subprocess.CalledProcessError(1, "gh")]
        with self.assertRaisesRegex(SystemExit, "::error::Cannot open"):
            promote.promote()
        self.gh.assert_not_called()
