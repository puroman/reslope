"""Run with python3 -B -m unittest discover -s .github/scripts."""
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import issue_hygiene as h


def issue(*names, association="OWNER", reason=None):
    return dict(number=42, node_id="id", user={"id": 7}, author_association=association,
                body="", labels=[{"name": n} for n in names], milestone={"number": 1},
                state="closed" if reason else "open", state_reason=reason,
                sub_issues_summary={"total": 0})


def event(item, action, commenter=None):
    payload = {"action": action}
    if commenter:
        payload["comment"] = {"user": {"id": commenter}}
    return h.reconcile("issues/42", item, payload)


class Rules(unittest.TestCase):
    def setUp(self):
        self.api = patch.object(h, "api").start()
        patch.object(h, "ENFORCE", False).start()
        self.addCleanup(patch.stopall)

    def test_security_and_priorities(self):
        item = issue("test-flake", "security", "area:ci", "p1")
        self.assertEqual(h.violations(item, h.labels(item)), [])
        self.assertEqual(h.violations(item, {"security", "area:ci"}), ["missing type"])
        names = h.labels(item) | {"bug", "p2", "epic"}
        self.assertEqual(h.violations(item, names), ["multiple types", "multiple priorities", "empty epic"])
        self.assertEqual(event(issue(*names), "labeled"), ["#42 +needs-triage"])

    def test_triage(self):
        outside = issue("bug", "area:web", association="CONTRIBUTOR")
        self.assertEqual(event(outside, "opened"), ["#42 +needs-triage"])
        self.assertEqual(event(outside, "transferred"), ["#42 +needs-triage"])
        self.assertEqual(event(outside, "unlabeled"), [])
        outside["labels"].append({"name": "needs-triage"})
        self.assertEqual(event(outside, "milestoned"), [])
        outside["author_association"] = "COLLABORATOR"
        self.assertEqual(event(outside, "milestoned"), ["#42 -needs-triage"])
        outside["milestone"] = None
        self.assertEqual(event(outside, "demilestoned"), [])
        outside["labels"].pop()
        self.assertEqual(event(outside, "unlabeled"), ["#42 +needs-triage"])

    def test_form_and_replay(self):
        item = issue("bug", "needs-triage", association="NONE")
        item["body"] = "### Area\r\n\r\nself-hosting\r\n\r\n### AI assistance"
        self.assertEqual(event(item, "opened"), ["#42 +area:self-hosting"])
        self.api.assert_not_called()
        item["labels"].append({"name": "area:self-hosting"})
        with patch.object(h, "ENFORCE", True):
            self.assertEqual(event(item, "opened"), [])
            self.api.assert_not_called()
        for value in ("Unsure", "security", "not-an-area"):
            self.assertIsNone(h.form_area("### Area\n\n" + value))

    def test_only_reporter_clears_info(self):
        item = issue("bug", "area:web", "needs-info")
        self.assertEqual(event(item, "created", 9), [])
        self.assertEqual(event(item, "created", 7), ["#42 -needs-info"])
        self.assertEqual(h.run("repo", {"issue": {"pull_request": {}}}), {})
        self.api.assert_not_called()

    def test_merged_closing_pr_only(self):
        def page(merged):
            prs = {"nodes": [{"merged": merged}], "pageInfo": {"hasNextPage": False}}
            return {"data": {"node": {"closedByPullRequestsReferences": prs}}}
        self.api.side_effect = [page(False), [], page(True)]
        item = issue(reason="completed")
        self.assertEqual(event(item, "closed"), ["#42 +needs-close-note"])
        self.assertEqual(event(item, "closed"), [])

    def test_close_reasons(self):
        for reason, good, bad in (
            ("completed", "Fixed in #1234 (merged 30 Dec 2026), shipped in v0.5.1", "Fixed in #1234"),
            ("completed", "Resolved by changing the parser on 2026-12-30", "Thanks!"),
            ("not_planned", "Not planned: outside scope", "Not planned: "),
            ("not_planned", "Duplicate of #11", "Duplicate of #42"),
            ("duplicate", "Duplicate of #11", "Not planned: no"),
        ):
            self.assertTrue(h.explained(issue(reason=reason), good))
            self.assertFalse(h.explained(issue(reason=reason), bad))

    def test_late_note_old_closure_and_reopen(self):
        item = issue(reason="not_planned")
        self.assertEqual(event(item, "edited"), [])
        self.assertEqual(event(item, "created", 7), [])
        self.api.assert_not_called()
        self.api.return_value = []
        self.assertEqual(event(item, "closed"), ["#42 +needs-close-note"])
        item["labels"].append({"name": "needs-close-note"})
        self.assertEqual(event(item, "closed"), [])
        self.api.return_value = [{"body": "Not planned: unsupported platform"}]
        self.assertEqual(event(item, "created", 7), ["#42 -needs-close-note"])
        self.assertEqual(event(issue("bug", "area:web", "needs-close-note"), "reopened"),
                         ["#42 -needs-close-note"])

    def test_report_cutoff(self):
        now = datetime.now(timezone.utc)
        item = issue("needs-triage", "chore", "area:server")
        item["created_at"] = (now - timedelta(hours=48)).isoformat()
        key = "Untriaged over 48 hours"
        self.assertEqual(h.sections([item], [], now)[key], [])
        self.assertEqual(h.sections([item], [], now + timedelta(seconds=1))[key], ["#42"])

    def test_non_destructive_sync(self):
        active = [l for l in h.CATALOG if not l.get("retired")]
        self.api.return_value = active + [{"name": "unmanaged"}]
        self.assertEqual(h.sync_labels("repo"), [])
        self.api.return_value = active[1:] + [dict(active[0], color="other")]
        self.assertEqual(h.sync_labels("repo"), ["Update " + active[0]["name"]])
        self.assertEqual(self.api.call_count, 2)
        with patch.object(h, "ENFORCE", True):
            self.api.return_value = active[1:]
            h.sync_labels("repo")
            self.api.assert_called_with("repo/labels", "POST", **active[0])

    def test_enforced_replay_writes_once(self):
        item = issue("bug", "area:server", "p0", "p1")
        with patch.object(h, "ENFORCE", True):
            event(item, "labeled")
            item["labels"].append({"name": "needs-triage"})
            event(item, "labeled")
            self.api.assert_called_once_with("issues/42/labels", "POST", labels=["needs-triage"])
