import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { agentPrompt as copied } from "../cli/src/agent-prompt";
import { t } from "../cli/src/i18n";
import { agentPrompt } from "../packages/ui/guide/agent-prompt";

it("the command line prints the prompt of the website", async () => {
  const file = "cli/src/agent-prompt.ts", before = await readFile(file, "utf8");
  try { execFileSync("bun", ["scripts/sync-agent-prompt.mjs"]); expect(await readFile(file, "utf8"), "Run bun run generate:agent-prompt").toBe(before); }
  finally { await writeFile(file, before); }
  for (const base of ["https://a.example", "https://a.example/reslope/"]) expect(copied(base, t, "Shelf")).toBe(agentPrompt(base, t, "Shelf"));
});
