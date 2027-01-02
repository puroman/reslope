import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { expect, test } from "vitest";

test("commit checks allow human collaborators and reject agent attribution", () => {
  const cwd = mkdtempSync(resolve(tmpdir(), "attribution-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Pat", "-c", "user.email=pat@example.org", "-c", "commit.gpgSign=false", ...args], { cwd });
  const check = () => execFileSync(process.execPath, [resolve("scripts/check-commit-msg.mjs"), "HEAD^"], { cwd, stdio: "pipe" });
  try {
    git("init", "-q");
    git("commit", "--allow-empty", "-sm", "Base");
    const bot = "--author=dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>";
    const title = "Bump @react-native-async-storage/async-storage from 1.23.100 to 1.24.100";
    git("commit", "--allow-empty", "-sm", title, bot);
    expect(check).not.toThrow();
    git("commit", "--allow-empty", "-m", "Unsigned update", bot);
    expect(check).toThrow(/sign off/i);
    git("commit", "--allow-empty", "-sm", title, "--author=dependabot[bot] <pat@example.org>");
    expect(check).toThrow(/title/i);
    const squashed = "Update design gallery page pictures after library sidebar change (#1357)";
    git("commit", "--allow-empty", "-sm", squashed);
    expect(check).not.toThrow();
    git("commit", "--allow-empty", "-m", squashed);
    expect(check).toThrow(/sign off/i);
    git("commit", "--allow-empty", "-sm", `${"a".repeat(72)} (#1357)`);
    expect(check).toThrow(/title/i);
    git("branch", "side");
    git("commit", "--allow-empty", "-sm", "Document Claude", "-m", "Co-authored-by: Alex <alex@example.org>");
    expect(check).not.toThrow();
    git("switch", "-q", "side");
    git("commit", "--allow-empty", "-sm", "Side");
    git("switch", "-q", "-");
    git("merge", "-q", "side", "-m", "Merge side", "-m", "Co-Authored-By: Claude Code <noreply@anthropic.com>");
    expect(check).toThrow(/human/i);
    git("commit", "--allow-empty", "-sm", "Change", "-m", "Co-authored-by: Claude <noreply@anthropic.com>");
    expect(check).toThrow(/human/i);
    git("commit", "--allow-empty", "-sm", "Change", "--author=Codex <codex@openai.com>");
    expect(check).toThrow(/human/i);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
