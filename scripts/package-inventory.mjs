import { existsSync, readFileSync, writeFileSync } from "node:fs";
import workspace from "../bun.lock";
import cli from "../cli/bun.lock";

const root = new URL("../", import.meta.url);
const path = new URL("docs/npm-packages.tsv", root);
const header = "Package\tVersion\tDeclared license\tLockfile";
const recorded = new Map(readFileSync(path, "utf8").trim().split("\n").slice(1).map(line => {
  const [name, version, license, scope] = line.split("\t");
  return [[name, version, scope].join("\t"), license];
}));
const checking = process.argv.includes("--check");

// The lockfile holds no licenses, and packages for other platforms are not installed here.
async function licenseOf(key, name, version, scope, folder) {
  const manifest = new URL(folder + "node_modules/" + key.match(/@[^/]+\/[^/]+|[^/]+/g).join("/node_modules/") + "/package.json", root);
  if (existsSync(manifest)) {
    const installed = JSON.parse(readFileSync(manifest, "utf8"));
    if (installed.name === name && installed.version === version) return installed.license;
  }
  const known = recorded.get([name, version, scope].join("\t"));
  if (known !== undefined || checking) return known;
  const response = await fetch(`https://registry.npmjs.org/${name}/${version}`);
  if (!response.ok) throw new Error(`Cannot read the license of ${name}@${version}: HTTP ${response.status}`);
  return (await response.json()).license;
}

const rows = new Set();
for (const [scope, lock, folder] of [["workspace", workspace, ""], ["cli", cli, "cli/"]]) {
  for (const [key, [id]] of Object.entries(lock.packages)) {
    const at = id.lastIndexOf("@");
    const name = id.slice(0, at), version = id.slice(at + 1);
    if (version.startsWith("workspace:")) continue;
    const license = await licenseOf(key, name, version, scope, folder);
    rows.add([name, version, typeof license === "string" ? license : "", scope].join("\t"));
  }
}
const output = [header, ...Array.from(rows).sort(), ""].join("\n");
if (checking) {
  if (readFileSync(path, "utf8") !== output) throw new Error("Run bun scripts/package-inventory.mjs to refresh the credits.");
} else {
  writeFileSync(path, output);
}
