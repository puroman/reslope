/**
 * What .github/workflows/desktop-release.yml has to know about a release: `check <tag>` before the build, and `gather <tag> <folder>` after it.
 * It needs no packages, and nobody has to sign in for it.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** What people download, from each of the computers that the workflow builds on. */
export const files = version => [`Reslope-${version}-mac-arm64.dmg`, `Reslope-${version}-mac-arm64.zip`, `reslope_${version}_amd64.deb`, `reslope_${version}_arm64.deb`];

/** Goes when the app is signed. The person who publishes the draft reads this first. */
const unsigned = "> [!CAUTION]\n> Do not publish this yet. No developer has signed the app for macOS, so a Mac refuses to open it.\n\n";

/** The version of a tag and its notes, if the code is really that version. */
export function check(tag, root) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (tag !== "v" + version) throw Error(`The code at ${tag} has the version ${version}`);
  const section = readFileSync(join(root, "CHANGELOG.md"), "utf8").split(/^(?=## )/m).find(part => part.startsWith(`## ${version} (`));
  if (!section) throw Error(`CHANGELOG.md has nothing about ${version}`);
  return { version, notes: unsigned + section.slice(section.indexOf("\n")).trim() + "\n" };
}

/** Adds the SHA-256 of each file, if the folder has all of them and nothing else. */
export function gather(version, folder) {
  const there = readdirSync(folder).sort(), expected = files(version).sort();
  if (there.join() !== expected.join()) throw Error(`The files are ${there.join(", ") || "missing"}, and not ${expected.join(", ")}`);
  writeFileSync(join(folder, "SHA256SUMS"), there.map(name => `${createHash("sha256").update(readFileSync(join(folder, name))).digest("hex")}  ${name}\n`).join(""));
}

if (import.meta.main) {
  const [what, tag, folder] = process.argv.slice(2), { version, notes } = check(tag, resolve(import.meta.dirname, "../../.."));
  if (what === "gather") {
    gather(version, folder);
    writeFileSync("notes.md", notes);
  }
}
