"""Run only from main. Never check out dev with the promotion token."""
import base64
import json
import os
import subprocess

from release_versions import check_versions


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True).strip()


def api(path, *fields):
    return json.loads(gh("api", f"repos/{os.environ['GH_REPO']}/{path}", *fields))


def covered(workflow, pr):
    # Look up the workflow itself, not an arbitrary check with the same name.
    sha = pr["head"]["sha"]
    runs = api(f"actions/workflows/{workflow}.yml/runs?branch=dev&head_sha={sha}&per_page=100")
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


def promote():
    if not api("compare/main...dev?per_page=1")["ahead_by"]:
        return
    pulls = api("pulls?state=open&base=main&head=puroman:dev")
    if pulls:
        pr = pulls[0]
    else:
        try:
            pr = api("pulls", "-f", "base=main", "-f", "head=dev",
                     "-f", "title=Promote dev to main",
                     "-f", "body=Merge the integration branch after ci-pass succeeds.")
        except subprocess.CalledProcessError:
            raise SystemExit("::error::Cannot open dev into main. Check branch conflicts and "
                             "whether GitHub Actions may create pull requests.") from None

    number = str(pr["number"])
    if pr.get("mergeable") is False:
        raise SystemExit(f"::error::Resolve conflicts on promotion PR #{number} before merging.")
    # Read only JSON at the PR head. Never execute code from dev with this token.
    sha = pr["head"]["sha"]
    def manifest(path):
        data = api(f"contents/{path}?ref={sha}")
        return json.loads(base64.b64decode(data["content"]))

    check_versions(manifest)
    if not covered("check", pr):
        # Send Check last so a partial dispatch can resume on the next schedule.
        for workflow in ("design", "desktop-postgres", "desktop-mac", "check"):
            if covered(workflow, pr):
                continue
            if api("branches/dev")["commit"]["sha"] != pr["head"]["sha"]:
                raise SystemExit("::error::dev moved during promotion. Check the new head on the next run.")
            gh("workflow", "run", workflow + ".yml", "--ref", "dev")
    if not pr.get("auto_merge"):
        try:
            gh("pr", "merge", number, "--auto", "--merge", "--match-head-commit", pr["head"]["sha"])
        except subprocess.CalledProcessError:
            raise SystemExit(f"::error::Cannot enable auto-merge on PR #{number}. Check conflicts, "
                             "head changes and the workflow token's merge permissions.") from None


if __name__ == "__main__":
    promote()
