"""Issue event reconciliation and Monday report. Requires Python 3.11+ and gh."""
import json
import os
import re
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

# JSON is a YAML subset, so the runner needs no extra packages.
CATALOG = json.loads((Path(__file__).parents[1] / "labels.yml").read_text())
TYPES = set("bug enhancement documentation chore test-flake question".split())
AREAS = {item["name"] for item in CATALOG if item["name"].startswith("area:")}
PRIORITIES = {"p0", "p1", "p2"}
MAINTAINERS = {"OWNER", "MEMBER", "COLLABORATOR"}
ENFORCE = os.getenv("ENFORCE") == "true"
FIX = re.compile(
    r"^(?:fixed|resolved) (?:in|by) \S.*?\s\(?"
    r"\b(?:v?\d+\.\d+(?:\.\d+)?|\d{4}-\d{2}-\d{2}|\d{1,2} [a-z]{3,9} \d{4})\b",
    re.I | re.S,
)
DUPLICATE = re.compile(r"Duplicate of #(\d+)\b", re.I)


def api(path, method="GET", pages=False, **payload):
    args = ["gh", "api", path, "--method", method]
    if pages:
        args += ["--paginate", "--slurp"]
    if payload:
        args += ["--input", "-"]
    output = subprocess.check_output(args, input=json.dumps(payload).encode())
    result = json.loads(output) if output else None
    return [item for page in result for item in page] if pages else result


def write(path, method, **payload):
    if ENFORCE:
        api(path, method, **payload)


def sync_labels(root):
    current = {item["name"]: item for item in api(root + "/labels?per_page=100", pages=True)}
    changes = []
    for label in CATALOG:
        if label.get("retired"):
            continue
        name = label["name"]
        if name not in current:
            changes.append("Create " + name)
            write(root + "/labels", "POST", **label)
        elif any(current[name][k] != label[k] for k in ("color", "description")):
            changes.append("Update " + name)
            write(root + "/labels/" + quote(name, safe=""), "PATCH",
                  color=label["color"], description=label["description"])
    return changes


def labels(issue):
    return {label["name"] for label in issue["labels"]}


def violations(issue, names):
    return [reason for reason, fails in (
        ("missing type", not names & TYPES),
        ("multiple types", len(names & TYPES) > 1),
        ("missing area", not names & AREAS),
        ("missing milestone", not issue["milestone"]),
        ("multiple priorities", len(names & PRIORITIES) > 1),
        ("empty epic", "epic" in names and not issue["sub_issues_summary"]["total"]),
    ) if fails]


def form_area(body):
    match = re.search(r"^### Area\s*\n\s*([a-z-]+)\s*$", body or "", re.M)
    name = "area:" + match[1] if match else None
    return name if name in AREAS else None


def merged_pr(issue):
    query = """
      query($id: ID!, $after: String) {
        node(id: $id) { ... on Issue {
          closedByPullRequestsReferences(first: 100, after: $after, includeClosedPrs: true) {
            nodes { merged }
            pageInfo { hasNextPage endCursor }
          }
        } }
      }"""
    cursor = None
    while True:
        data = api("graphql", "POST", query=query, variables={"id": issue["node_id"], "after": cursor})
        prs = data["data"]["node"]["closedByPullRequestsReferences"]
        if any(pr["merged"] for pr in prs["nodes"]):
            return True
        if not prs["pageInfo"]["hasNextPage"]:
            return False
        cursor = prs["pageInfo"]["endCursor"]


def explained(issue, text):
    text = text.strip()
    reason = issue["state_reason"]
    if reason == "completed":
        return bool(FIX.match(text))
    duplicate = DUPLICATE.match(text)
    if duplicate:
        return int(duplicate[1]) != issue["number"]
    return reason == "not_planned" and bool(re.match(r"Not planned:\s*\S", text, re.I))


def has_evidence(path, issue):
    if issue["state_reason"] == "completed" and merged_pr(issue):
        return True
    return any(explained(issue, comment["body"])
               for comment in api(path + "/comments?per_page=100", pages=True))


def reconcile(path, issue, event):
    before = labels(issue)
    after = before.copy()
    action = event["action"]
    if issue["state"] == "open":
        after.discard("needs-close-note")
        if action in {"opened", "transferred", "edited"} and "comment" not in event:
            area = form_area(issue["body"])
            if area:
                after.add(area)
        if "comment" in event and event["comment"]["user"]["id"] == issue["user"]["id"]:
            after.discard("needs-info")
        outside = issue["author_association"] not in MAINTAINERS
        if violations(issue, after) or (outside and action in {"opened", "transferred"}):
            after.add("needs-triage")
        elif not outside:
            after.discard("needs-triage")
    elif action == "closed" or ("comment" in event and "needs-close-note" in before):
        # Never audit old closures on unrelated label, edit or milestone events.
        if has_evidence(path, issue):
            after.discard("needs-close-note")
        else:
            after.add("needs-close-note")

    added = sorted(after - before)
    removed = sorted(before - after)
    if added:
        write(path + "/labels", "POST", labels=added)
    for name in removed:
        write(path + "/labels/" + name, "DELETE")
    return [f"#{issue['number']} {sign}{name}" for sign, names in (("+", added), ("-", removed))
            for name in names]


def sections(opened, closed, now):
    problems, triage, overdue = [], [], []
    for issue in opened:
        names = labels(issue)
        reasons = violations(issue, names)
        ref = f"#{issue['number']}"
        if reasons:
            problems.append(f"{ref} — {', '.join(reasons)}")
        if reasons or "needs-triage" in names:
            triage.append(ref)
            if datetime.fromisoformat(issue["created_at"]) < now - timedelta(hours=48):
                overdue.append(ref)
    return {
        "Open rule violations": problems,
        "Awaiting triage": triage,
        "Untriaged over 48 hours": overdue,
        "Closed issues needing evidence": [f"#{i['number']}" for i in closed],
    }


def run(root, event):
    if "issue" in event:
        if "pull_request" in event["issue"]:
            return {}
        path = f"{root}/issues/{event['issue']['number']}"
        issue = api(path)
        changes = reconcile(path, issue, event)
        findings = violations(issue, labels(issue)) if issue["state"] == "open" else []
        return {"Current violations": findings, "Label changes": changes}

    def issues(filters):
        return [i for i in api(f"{root}/issues?per_page=100&{filters}", pages=True)
                if "pull_request" not in i]

    report = sections(issues("state=open"), issues("state=closed&labels=needs-close-note"),
                      datetime.now(timezone.utc))
    report["Label catalog changes"] = sync_labels(root)
    return report


if __name__ == "__main__":
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    report = run("repos/" + os.environ["GITHUB_REPOSITORY"], event)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print("# Issue hygiene report", "— enforce" if ENFORCE else "— report only", file=summary)
        for heading, rows in report.items():
            print(f"\n## {heading} ({len(rows)})\n", file=summary)
            print("\n".join("- " + row for row in rows) or "None.", file=summary)
