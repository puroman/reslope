import { execFileSync } from "node:child_process";

const base = process.argv[2] ?? "origin/main";
const log = execFileSync("git", ["log", "-z", "--format=%P%x00%an <%ae>%x00%B", base + "..HEAD"], { encoding: "utf8" });
const fields = log.split("\0");
const agentName = /^(?:Claude Code|OpenAI Codex|GitHub Copilot|Copilot|Gemini CLI|Cursor Agent|(?:claude|copilot|codex|devin|cursor)\[bot\])\s*</i;
const agentEmail = /<(?:noreply@anthropic\.com|codex@openai\.com|copilot@github\.com|(?:\d+\+)?(?:claude|copilot|codex|devin|cursor)\[bot\]@users\.noreply\.github\.com)>/i;
const isAgent = identity => agentName.test(identity) || agentEmail.test(identity);

for (let i = 0; i < fields.length - 1; i += 3) {
  const parents = fields[i];
  const author = fields[i + 1];
  const message = fields[i + 2].trim();
  const title = message.split("\n")[0];
  const credits = message.matchAll(/^Co-authored-by:[ \t]*(.+)$/gim);
  if (isAgent(author) || Array.from(credits).some(match => isAgent(match[1]))) {
    console.error("Credit the human running the agent as author and keep co-author credits for people.", title);
    process.exitCode = 1;
  }
  if (parents.includes(" ")) continue;
  const dependabot = author === "dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>";
  const subject = title.replace(/ \(#\d+\)$/, "");
  if ((!dependabot && subject.length >= 72) || !/^Signed-off-by: .+ <[^<>]+>$/mi.test(message)) {
    console.error("Use a title under 72 characters and sign off with git commit -s.", title);
    process.exitCode = 1;
  }
}
