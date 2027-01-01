"""Report failed push jobs without running or reproducing their diagnostics."""
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path


def eligible(run):
    return (run["name"] in {"Check", "Desktop app on macOS", "Local library of the desktop app"}
            and run["event"] == "push" and run["conclusion"] == "failure"
            and run["head_branch"] in {"dev", "main"})


def titles(log):
    found = {}
    for line in log.splitlines():
        line = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", line)
        line = re.sub(r"^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z\s+", "", line).strip()
        if line.startswith("(fail) "):
            title = re.sub(r"\s+\[[\d.]+m?s\]$", "", line[7:])
        elif line.startswith("FAIL ") and " > " in line:
            title = line.split(" > ", 1)[1]
        else:
            continue
        if title.strip():
            found[title.strip()] = line.split(maxsplit=1)[0]
    return found


def display(text):
    # Never copy surrounding output. Withhold even the title for likely credentials.
    if re.search(r"(?i)://|\*{3}|bearer\s|[\w-]+\s*=\s*\S|"
                 r"(?:password|secret|token|api[_-]?key)\s*:\s*\S|[\w-]{32,}|"
                 r"gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|[\w.+-]+@[\w.-]+\.\w+", text):
        return "[sensitive text withheld]"
    return "".join(c for c in text if c.isprintable())[:180].translate(
        str.maketrans({"@": "＠", "`": "'", "<": "‹", ">": "›"}))


def matches(issue, marker, test):
    body = issue["body"] or ""
    if marker in body:
        return True
    if not test or not any(label["name"] == "test-flake" for label in issue["labels"]):
        return False
    # Older, manually filed flakes often quote just the leaf test name.
    text = issue["title"] + "\n" + body
    leaf = test.rsplit(" > ", 1)[-1]
    full_name = re.search(r"(?<!\w)" + re.escape(test) + r"(?!\w)", text)
    return bool(full_name) or any(f"{q}{leaf}{q}" in text for q in ('"', "'", "`"))


def report(api, run):
    failures = {}
    excerpts = {}
    for job in api.jobs(run):
        if job["conclusion"] != "failure":
            continue
        log = api.logs(job)
        parsed = titles(log)
        if job["name"] == "ci-pass" and not parsed:
            continue  # Check already reports the individual jobs behind this summary.
        for test in parsed or [None]:
            key = ("test", test) if test else ("job", run["name"], job["name"])
            failures.setdefault(key, []).append(job)
            if test:
                excerpts[key] = f"{parsed[test]} {display(test)}"
            else:
                # Only allow known runner diagnostics, never arbitrary error text.
                exit_line = re.search(r"Process completed with exit code [0-9]+\.", log)
                step = next((s["name"] for s in job.get("steps", [])
                             if s["conclusion"] == "failure"), None)
                excerpts[key] = (exit_line[0] if exit_line else
                                 f"Failed step: {display(step)}" if step else
                                 "Job failed without a test title")

    if not failures:
        return
    issues = api.issues()
    for key, jobs in failures.items():
        test = key[1] if key[0] == "test" else None
        # Hash the full name before truncation or redaction.
        digest = hashlib.sha256(json.dumps(key).encode()).hexdigest()
        marker = f"<!-- test-failure: {digest} -->"
        previous = [i for i in issues if matches(i, marker, test)]
        current = next((i for i in previous if i["state"] == "open"), None)
        links = ", ".join(f"[{display(j['name'])}]({j['html_url']})" for j in jobs)
        details = (f"[{run['name']}, attempt {run['run_attempt']}]({run['html_url']}"
                   f"/attempts/{run['run_attempt']}) on `{run['head_branch']}` "
                   f"at `{run['head_sha']}`\n\nJobs: {links}")
        if current:
            api.comment(current["number"], f"Failed again. {details}")
            continue

        flake = any(label["name"] == "test-flake" for i in previous for label in i["labels"])
        labels = ["test-flake" if flake else "bug", "area:ci", "needs-triage"]
        if test:
            title = f"Test failed: {display(test)}"
        else:
            title = f"{run['name']} failed: {display(jobs[0]['name'])}"
        body = (f"{marker}\nOpened automatically after a failed push check.\n\n{details}\n\n"
                f"Failure excerpt:\n\n    {excerpts[key]}\n\n"
                "Re-run the linked job and verify that it passes.")
        if previous:
            body += f"\n\nPreviously tracked in #{previous[0]['number']}."
        api.create(title, body, labels)


class GitHub:
    def __init__(self):
        self.root = "repos/" + os.environ["GITHUB_REPOSITORY"]
        self.backlog = None

    def get(self, path, *args):
        return subprocess.check_output(["gh", "api", self.root + path, *args]).decode(errors="replace")

    def items(self, path, query):
        params = "?per_page=100" + ("&state=all" if path == "/issues" else "")
        output = self.get(path + params, "--paginate", "--jq", query)
        return [json.loads(line) for line in output.splitlines()]

    def jobs(self, run):
        return self.items(f"/actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs", ".jobs[]")

    def logs(self, job):
        try:
            return self.get(f"/actions/jobs/{job['id']}/logs", "--allow-escape-sequences")
        except subprocess.CalledProcessError:
            return ""  # Jobs can fail before a log is uploaded.

    def issues(self):
        return self.items("/issues", '.[] | select(.pull_request == null and '
                          '(((.body // "") | contains("<!-- test-failure:")) or '
                          'any(.labels[]; .name == "test-flake")))')

    def post(self, path, **data):
        subprocess.run(["gh", "api", self.root + path, "--input", "-", "--silent"],
                       input=json.dumps(data).encode(), check=True)

    def create(self, title, body, labels):
        if self.backlog is None:
            self.backlog = next(m["number"] for m in self.items("/milestones", ".[]")
                                if m["title"] == "Backlog")
        self.post("/issues", title=title, body=body, labels=labels, milestone=self.backlog)

    def comment(self, number, body):
        self.post(f"/issues/{number}/comments", body=body)


if __name__ == "__main__":
    run = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())["workflow_run"]
    if eligible(run):
        report(GitHub(), run)
