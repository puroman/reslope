import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { build } from "../build.mjs";

// The Electron suites in one Bun process use the same bundles. A standalone file still builds its own.
let desktop: Promise<void> | undefined;
let apiBuilt = false;
export async function buildDesktop() {
  await (desktop ??= build().then(() => {}));
}

export async function buildWithApi() {
  await buildDesktop();
  if (apiBuilt) return;
  execFileSync(process.execPath, ["run", "build"], { cwd: join(import.meta.dirname, "../../api") });
  apiBuilt = true;
}
