import os
import subprocess
import unittest
from unittest.mock import call, patch

import promote


PR_RUN = dict(event="pull_request", display_title="PR #7 into main",
              head_repository=dict(full_name="puroman/reslope"))


MERGE = call("pr", "merge", "7", "--auto", "--merge", "--match-head-commit", "abc")


def head(ref, sha="abc", repo="puroman/reslope"):
    return dict(ref=ref, sha=sha, repo=repo and dict(full_name=repo))


class PromotionTests(unittest.TestCase):
    def setUp(self):
        self.pr = dict(number=7, head=head("promote/20270102-061700"), auto_merge=None)
        self.runs = {}
        self.jobs = []
        self.pulls = [self.pr]
        self.ahead = 1
        self.enterContext(patch.dict(os.environ, GH_REPO="puroman/reslope"))

        def api(path, *args):
            if path == "compare/main...abc?per_page=1":
                return dict(ahead_by=self.ahead)
            if path.startswith("pulls?"):
                return self.pulls
            if path == "git/refs":
                return dict(ref=args[1].removeprefix("ref="))
            if path == "pulls":
                self.pr["head"]["ref"] = args[3].removeprefix("head=")
                return self.pr
            if path == "branches/dev":
                return dict(commit=dict(sha="abc"))
            if path.startswith("actions/workflows/"):
                self.assertIn(f"branch={promote.quote(self.pr['head']['ref'], safe='')}&head_sha=abc", path)
                return dict(workflow_runs=self.runs.get(path.split("/")[2].split(".")[0], []))
            if path == "actions/runs/8/jobs":
                return dict(jobs=self.jobs)
            self.fail(path)

        self.api = self.enterContext(patch.object(promote, "api", side_effect=api))
        self.gh = self.enterContext(patch.object(promote, "gh"))

    def test_no_changes(self):
        self.ahead = 0
        promote.promote()
        self.assertEqual(self.api.call_count, 2)
        self.gh.assert_not_called()

    def test_create_and_dispatch(self):
        self.pulls = []
        self.runs["check"] = [dict(event="push", status="completed"),
                              dict(PR_RUN,
                                   status="completed", conclusion="action_required")]
        promote.promote()
        ref, pull = [c.args for c in self.api.call_args_list if c.args[0] in ("git/refs", "pulls")]
        branch = self.pr["head"]["ref"]
        self.assertRegex(branch, r"^promote/\d{8}-\d{6}$")
        self.assertEqual(ref, ("git/refs", "-f", f"ref=refs/heads/{branch}", "-f", "sha=abc"))
        self.assertEqual(pull[:5], ("pulls", "-f", "base=main", "-f", f"head={branch}"))
        self.assertEqual(self.gh.call_args_list, [
            call("workflow", "run", name + ".yml", "--ref", branch)
            for name in ("design", "desktop-postgres", "desktop-mac", "check")
        ] + [MERGE])

    def test_never_reuses_dev_forks_or_other_branches(self):
        self.pulls = [dict(number=n, head=h) for n, h in enumerate((
            head("dev"), head("hotfix/x"), head("promote/x", repo="contributor/reslope"),
            head("promote/x", repo=None)))]
        promote.promote()
        self.assertIn("git/refs", [c.args[0] for c in self.api.call_args_list])
        self.assertEqual(self.gh.call_args_list[-1], MERGE)

    def test_dev_moved_past_open_promotion(self):
        self.pulls = [dict(number=5, head=head("promote/20270102-001700", "old")),
                      dict(number=6, head=head("promote/manual", "old"))]
        promote.promote()
        self.assertEqual(self.gh.call_args_list[-3:], [
            MERGE, call("pr", "close", "5", "--comment", "Replaced by #7."),
            call("api", "-X", "DELETE", "repos/puroman/reslope/git/refs/heads/promote/20270102-001700")])

    def test_existing_pr(self):
        self.pr["auto_merge"] = dict(merge_method="merge")
        for status in ("queued", "in_progress", "completed"):
            self.runs["check"] = [dict(PR_RUN,
                                       status=status, conclusion="failure", id=8)]
            self.jobs = [dict(name="ci-pass", status="completed", conclusion="failure")]
            promote.promote()
            self.gh.assert_not_called()
            self.assertNotIn("git/refs", [c.args[0] for c in self.api.call_args_list])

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
        denied = subprocess.CalledProcessError(1, "gh")
        start = [dict(commit=dict(sha="abc")), dict(ahead_by=1), []]
        self.api.side_effect = [*start, denied]
        with self.assertRaisesRegex(SystemExit, "::error::Cannot create promote/"):
            promote.promote()
        self.gh.assert_not_called()
        self.api.side_effect = [*start, {}, denied]
        with self.assertRaisesRegex(SystemExit, "::error::Cannot open promote/"):
            promote.promote()
        self.assertRegex(self.gh.call_args.args[-1], r"/git/refs/heads/promote/\d{8}-\d{6}$")
