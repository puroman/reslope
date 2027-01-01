import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trimEnd();

export function comparison(env) {
  switch (env.GITHUB_EVENT_NAME) {
    case "pull_request":
      if (!env.PR_BASE_SHA || !env.PR_HEAD_SHA) throw new Error("Missing pull request commit IDs");
      return env.PR_BASE_SHA + "..." + env.PR_HEAD_SHA;
    case "push":
      if (env.PUSH_BEFORE && !/^0+$/.test(env.PUSH_BEFORE)) return env.PUSH_BEFORE + "..HEAD";
      return "HEAD^..HEAD";
    case "workflow_dispatch":
      return env.GITHUB_REF === "refs/heads/main" ? "HEAD^..HEAD" : "origin/main...HEAD";
    default:
      return "origin/dev...HEAD";
  }
}

export function missingAcceptance(changes) {
  if (changes.some(([status, file]) => /^[AM]$/.test(status) && /^test\/(?:agent-acceptance\/.+\.ts|remote-mcp\/session\.ts)$/.test(file))) return;
  return changes.find(([, file]) => /^(packages\/contracts\/routes|src\/lib|apps\/api\/src)\//.test(file))?.[1];
}

if (import.meta.main) {
  const range = process.argv[2] || comparison(process.env);
  // Treat moves as deletion + addition, including moves out of feature directories.
  const fields = git("diff", "--name-status", "--no-renames", "-z", range, "--").split("\0");
  const changes = [];
  for (let i = 0; i + 1 < fields.length; i += 2) changes.push([fields[i], fields[i + 1]]);
  const file = missingAcceptance(changes);
  if (file) {
    console.error("::error file=" + file + ",title=Agent acceptance::Add or update an agent acceptance scenario or its harness for this change.");
    process.exitCode = 1;
  } else console.log("Agent acceptance change check passed for " + range);
}
