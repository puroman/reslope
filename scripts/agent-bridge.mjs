/**
 * What an agent starts to reach the library of the desktop app: `reslope mcp` with the access that the app keeps in a file. agent-bridge.mjs <file>
 * parts/pack.mjs of the desktop app bundles it, and the app's own Bun runs it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createBridge } from "../apps/desktop/src/agents/bridge.ts";
import { serveMcp } from "../cli/src/mcp.ts";

// Bun would send the token through a proxy, also to this computer.
for (const name of Object.keys(process.env)) if (/^(https?|all)_proxy$/i.test(name)) delete process.env[name];
console.log = console.info = console.debug = console.error;
const { release } = JSON.parse(readFileSync(join(import.meta.dirname, "../../../version.json"), "utf8"));
const bridge = createBridge(process.argv[2], fetch), closed = new Promise(done => process.stdin.once("end", done).once("close", done));
// The address and the token here are only names. The bridge puts the real ones into each request.
await serveMcp({ version: release, baseUrl: "http://reslope.localhost", token: "the-app-has-it", log: console.error, fetch: (_address, init) => bridge(init) }, new StdioServerTransport(), closed);
process.exit();
