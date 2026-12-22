import { readFileSync, writeFileSync } from "node:fs";

const rows = new Set();
for (const [scope, file] of [["workspace", "package-lock.json"], ["cli", "cli/package-lock.json"]]) {
  const lock = JSON.parse(readFileSync(new URL("../" + file, import.meta.url)));
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!path.includes("node_modules/") || pkg.link) continue;
    const name = pkg.name ?? path.split("node_modules/").at(-1);
    rows.add([name, pkg.version, pkg.license, scope].join("\t"));
  }
}
const path = new URL("../docs/npm-packages.tsv", import.meta.url);
const output = ["Package\tVersion\tDeclared license\tLockfile", ...Array.from(rows).sort(), ""].join("\n");
if (process.argv.includes("--check")) {
  if (readFileSync(path, "utf8") !== output) throw new Error("Run node scripts/package-inventory.mjs to refresh the credits.");
} else {
  writeFileSync(path, output);
}
