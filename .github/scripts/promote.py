"""Run only from main. Never check out dev with the promotion token."""
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from urllib.parse import quote


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True).strip()


def api(path, *fields):
    return json.loads(gh("api", f"repos/{os.environ['GH_REPO']}/{path}", *fields))


def covered(workflow, pr):
    # Look up the workflow itself, not an arbitrary check with the same name.
    sha, branch = pr["head"]["sha"], quote(pr["head"]["ref"], safe="")
    runs = api(f"actions/workflows/{workflow}.yml/runs?branch={branch}&head_sha={sha}&per_page=100")
    for run in runs["workflow_runs"]:
        if run["event"] == "pull_request":
            # Metadata-only runs have no gate. The API can omit PR associations.
            if run["display_title"] != f"PR #{pr['number']} into main":
                continue
            if run["head_repository"] is None or run["head_repository"]["full_name"] != "puroman/reslope":
                continue
        elif run["event"] != "workflow_dispatch":
            continue
        if run["status"] in ("queued", "in_progress", "requested", "pending", "waiting"):
            return True
        if run["status"] != "completed" or run["conclusion"] == "action_required":
            continue
        if workflow != "check":
            return True
        jobs = api(f"actions/runs/{run['id']}/jobs")["jobs"]
        if any(j["name"] == "ci-pass" and j["status"] == "completed" for j in jobs):
            # A real failure needs a new commit. Metadata edits have no ci-pass.
            return True
    return False


def open_promotion(sha):
    # Merging deletes the head branch, so the head must never be dev itself.
    branch = datetime.now(timezone.utc).strftime("promote/%Y%m%d-%H%M%S")
    try:
        api("git/refs", "-f", f"ref=refs/heads/{branch}", "-f", f"sha={sha}")
    except subprocess.CalledProcessError:
        raise SystemExit(f"::error::Cannot create {branch}. GitHub can refuse the workflow token when dev "
                         "changes workflow files. A maintainer can run: git push origin "
                         f"{sha}:refs/heads/{branch} and open a PR from it into main.") from None
    try:
        return api("pulls", "-f", "base=main", "-f", f"head={branch}",
                   "-f", "title=Promote dev to main",
                   "-f", "body=Merge the integration branch after ci-pass succeeds.")
    except subprocess.CalledProcessError:
        gh("api", "-X", "DELETE", f"repos/{os.environ['GH_REPO']}/git/refs/heads/{branch}")
        raise SystemExit(f"::error::Cannot open {branch} into main. Check branch conflicts and "
                         "whether GitHub Actions may create pull requests.") from None


def close_superseded(pulls, current):
    # Only branches this script named. A maintainer's promote/<name> stays open.
    for pr in pulls:
        branch = pr["head"]["ref"]
        if pr["number"] != current["number"] and re.fullmatch(r"promote/\d{8}-\d{6}", branch):
            gh("pr", "close", str(pr["number"]), "--comment", f"Replaced by #{current['number']}.")
            gh("api", "-X", "DELETE", f"repos/{os.environ['GH_REPO']}/git/refs/heads/{branch}")


def promote():
    sha = api("branches/dev")["commit"]["sha"]
    if not api(f"compare/main...{sha}?per_page=1")["ahead_by"]:
        return
    pulls = [pr for pr in api("pulls?state=open&base=main&per_page=100")
             if pr["head"]["ref"].startswith("promote/")
             and (pr["head"]["repo"] or {}).get("full_name") == "puroman/reslope"]
    pr = next((pr for pr in pulls if pr["head"]["sha"] == sha), None) or open_promotion(sha)

    number = str(pr["number"])
    if pr.get("mergeable") is False:
        raise SystemExit(f"::error::Resolve conflicts on promotion PR #{number} before merging.")
    if not covered("check", pr):
        # Send Check last so a partial dispatch can resume on the next schedule.
        for workflow in ("design", "desktop-postgres", "desktop-mac", "check"):
            if covered(workflow, pr):
                continue
            gh("workflow", "run", workflow + ".yml", "--ref", pr["head"]["ref"])
    if not pr.get("auto_merge"):
        try:
            gh("pr", "merge", number, "--auto", "--merge", "--match-head-commit", pr["head"]["sha"])
        except subprocess.CalledProcessError:
            raise SystemExit(f"::error::Cannot enable auto-merge on PR #{number}. Check conflicts, "
                             "head changes and the workflow token's merge permissions.") from None
    close_superseded(pulls, pr)


if __name__ == "__main__":
    promote()
