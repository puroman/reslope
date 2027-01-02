import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import workspace from "../bun.lock";
import cli from "../cli/bun.lock";
import { checkPolicy, loadPolicy } from "./license-policy.mts";

const root = new URL("../", import.meta.url);
const path = new URL("docs/npm-packages.tsv", root);
const header = "Package\tVersion\tDeclared license\tLockfile";
const licenses = new Map();
const recorded = new Map(readFileSync(path, "utf8").trim().split("\n").slice(1).map(line => {
  const [name, version, license, scope] = line.split("\t");
  if (!licenses.has(name)) licenses.set(name, new Set());
  licenses.get(name).add(license);
  return [[name, version, scope].join("\t"), license];
}));
const checking = process.argv.includes("--check");

function onlyDependabot() {
  const { PR_BASE_SHA, PR_HEAD_SHA } = process.env;
  if (!PR_BASE_SHA || !PR_HEAD_SHA) return false;
  const authors = execFileSync("git", ["log", "--format=%an <%ae>", PR_BASE_SHA + ".." + PR_HEAD_SHA], { encoding: "utf8" });
  return authors.trimEnd().split("\n").every(author => author === "dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>");
}
const botUpdate = checking && onlyDependabot();

const registry = new Map();
async function fromRegistry(id) {
  const response = await fetch("https://registry.npmjs.org/" + id, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return (await response.json()).license;
}

// The lockfile holds no licenses. Ask the registry about packages that are not installed here, such as builds for other
// platforms, and never trust the recorded license, which anyone can edit.
function licenseOf(key, name, version, folder) {
  const manifest = new URL(folder + "node_modules/" + key.match(/@[^/]+\/[^/]+|[^/]+/g).join("/node_modules/") + "/package.json", root);
  if (existsSync(manifest)) {
    const installed = JSON.parse(readFileSync(manifest, "utf8"));
    if (installed.name === name && installed.version === version) return installed.license;
  }
  const id = `${name}/${version}`;
  if (!registry.has(id)) registry.set(id, fromRegistry(id));
  return registry.get(id);
}

const policy = loadPolicy();
const violations = [];
const packages = new Map();
const entries = [["workspace", workspace, ""], ["cli", cli, "cli/"]].flatMap(([scope, lock, folder]) =>
  Object.entries(lock.packages).map(([key, [id]]) => ({ scope, folder, key, id })));
await Promise.all(Array.from({ length: 32 }, async () => {
  for (let entry; (entry = entries.pop());) {
    const { scope, folder, key, id } = entry;
    const at = id.lastIndexOf("@");
    const name = id.slice(0, at), version = id.slice(at + 1);
    if (version.startsWith("workspace:")) continue;
    let declared;
    try {
      declared = await licenseOf(key, name, version, folder);
    } catch (error) {
      violations.push({ code: "license-lookup-failed", package: id, license: null, scope,
        action: `Cannot read the license of ${id}: ${error.message}. Run bun install and bun install --cwd cli, check the network and try again.` });
      continue;
    }
    const record = declared === undefined && policy.declared.find(other => other.package === name && other.version === version);
    const license = record ? record.license : typeof declared === "string" ? declared : "";
    const row = [name, version, license, scope].join("\t");
    if (packages.has(row)) continue;
    packages.set(row, { name, version, license, scope, recorded: !!record });
    const known = recorded.get([name, version, scope].join("\t"));
    if (botUpdate && (known === undefined ? licenses.has(name) && !licenses.get(name).has(license) : license !== known))
      violations.push({ code: "license-changed", package: id, license, scope,
        action: `License changed for ${id}. A person must review it and run bun scripts/package-inventory.mjs.` });
  }
}));
// After a failed lookup the list is incomplete, so unused exceptions and old credits would be false reports.
if (!violations.some(({ code }) => code === "license-lookup-failed")) {
  const rows = Array.from(packages.keys()).sort();
  violations.push(...checkPolicy(rows.map(row => packages.get(row)), policy));
  const output = [header, ...rows, ""].join("\n");
  if (!checking) writeFileSync(path, output);
  else if (!botUpdate && readFileSync(path, "utf8") !== output)
    violations.push({ code: "inventory-stale", package: null, license: null, scope: "inventory",
      action: "Run bun scripts/package-inventory.mjs to refresh the credits." });
}
for (const violation of violations) console.error(JSON.stringify(violation));
if (violations.length) process.exitCode = 1;
else console.log("Checked the licenses of %d packages.", packages.size);
