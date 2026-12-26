/** Starts the test app once, or the packed one that is named, and looks whether it stays out of the Dock and out of the focus. For run.sh. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { build } from "../../build.mjs";
import { openApp, openProgram } from "../../parts/open-app.mts";
import { pretend } from "../local-programs.mts";

await build();
const profile = realpathSync(mkdtempSync("/tmp/reslope-")); pretend(join(profile, "parts"));
const says = (...values: string[]) => { try { return execFileSync("lsappinfo", values, { encoding: "utf8" }).trim(); } catch { return ""; } };
const before = says("front"), packed = process.argv[2];
const app = packed ? openProgram(packed, profile) : openApp(profile, join(profile, "parts"));
const front = new Set<string>(), kinds = new Set<string>(); let ready = false;
for (const end = Date.now() + 6000; Date.now() < end; await pause(60)) {
  front.add(says("front"));
  const mine = says("find", "pid=" + app.pid), kind = mine && says("info", "-only", "ApplicationType", mine);
  if (kind) kinds.add(kind);
  if (!ready) ready = await Promise.race([app.ask<boolean>("ready").catch(() => false), pause(40).then(() => false)]);
}
const mine = says("find", "pid=" + app.pid);
app.kill(); const late = setTimeout(() => app.kill("SIGKILL"), 8000), gone = await app.gone; clearTimeout(late);
rmSync(profile, { recursive: true, force: true });
const inDock = [...kinds].some(kind => /Foreground/.test(kind)), took = !!mine && front.has(mine);
console.log(JSON.stringify({ ready, gone, kinds: [...kinds], inDock, took, frontChanged: front.size > 1, before }));
process.exit(ready && !inDock && !took ? 0 : 1);
