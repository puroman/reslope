/**
 * What .github/workflows/desktop-release.yml has to know about a release: `check <tag>` before the build, and `gather <tag> <folder>` after it.
 * It needs no packages, and nobody has to sign in for it.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** What people download, from each of the computers that the workflow builds on. */
export const files = version => [`Reslope-${version}-mac-arm64.dmg`, `Reslope-${version}-mac-arm64.zip`, `Reslope-${version}-windows-x64.exe`, `reslope_${version}_amd64.deb`, `reslope_${version}_arm64.deb`];

/** The version of a tag, if the code is really that version. */
export function check(tag, root) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (tag !== "v" + version) throw Error(`The code at ${tag} has the version ${version}`);
  return version;
}

/** The section of the changelog, as the release shows it. A link from the top folder of the repository would lead nowhere there. */
export function notes(version, root) {
  const log = readFileSync(join(root, "CHANGELOG.md"), "utf8"), start = log.indexOf(`\n## ${version} (`);
  const text = start < 0 ? "" : log.slice(log.indexOf("\n", start + 1)).split("\n## ")[0].trim();
  if (!text) throw Error(`CHANGELOG.md has nothing about ${version}. Run: bun run changelog ${version} YYYY-MM-DD "What the release is about."`);
  return text.replace(/\]\((?![a-z]+:|#)/g, `](https://github.com/puroman/reslope/blob/v${version}/`) + "\n";
}

/** Where an app finds the newest version. src/updates.ts reads the first field, and Squirrel, which replaces the app on macOS, reads the others. */
const list = version => ({ currentRelease: version, releases: [{ version, updateTo: { version, url: `https://github.com/puroman/reslope/releases/download/v${version}/Reslope-${version}-mac-arm64.zip` } }] });

/** Adds the SHA-256 of each file and the list for the apps, if the folder has all files and nothing else. */
export function gather(version, folder) {
  const there = readdirSync(folder).sort(), expected = files(version).sort();
  if (there.join() !== expected.join()) throw Error(`The files are ${there.join(", ") || "missing"}, and not ${expected.join(", ")}`);
  writeFileSync(join(folder, "SHA256SUMS"), there.map(name => `${createHash("sha256").update(readFileSync(join(folder, name))).digest("hex")}  ${name}\n`).join(""));
  writeFileSync(join(folder, "releases.json"), JSON.stringify(list(version), null, 2) + "\n");
}

if (import.meta.main) {
  const [what, tag, folder] = process.argv.slice(2), root = resolve(import.meta.dirname, "../../.."), version = check(tag, root);
  // Before the build, so that a release without notes stops in seconds.
  const text = notes(version, root);
  if (what === "gather") {
    gather(version, folder);
    writeFileSync(join(folder, "notes.md"), text);
  }
}
