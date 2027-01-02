// Launch from outside the checkout, with no saved account or server credentials.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const cwd = mkdtempSync(join(tmpdir(), "reslope-consumer-"));
const client = new Client({ name: "package-test", version: "1" });
try {
  await client.connect(new StdioClientTransport({
    cwd, command: "npx", args: ["--yes", "--package=" + resolve(process.argv[2]), "reslope", "mcp"],
    env: { RESLOPE_CONFIG_DIR: cwd },
  }));
  const { tools } = await client.listTools();
  assert(tools.some(tool => tool.name === "reslope_find"));
  console.log(`Listed ${tools.length} tools`);
} finally {
  await client.close();
  rmSync(cwd, { recursive: true, force: true });
}
