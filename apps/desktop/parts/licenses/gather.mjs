/**
 * Writes the terms and the exact sources of what is linked into Bun and libvips, for LICENSES.txt: `bun apps/desktop/parts/licenses/gather.mjs`.
 * Only after an update of Bun or sharp. pack.mjs stops when the files for the new version are missing. It downloads all sources, about 200 MB.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const here = import.meta.dirname, root = resolve(here, "../../../.."), work = mkdtempSync(join(tmpdir(), "reslope-terms-"));
const terms = /^(licen[sc]e|copying|copyright|notice|patents|ftl)/i, noTerms = /\.(rtf|py|sh|rs|js|ts)$|BUILDTOOLS/i;
/** Many texts differ only in who has the copyright and in their line breaks. Such a text comes once, with everybody's own lines above it. */
const texts = new Map(), without = [], holder = /^\W*(copyright (?!notice|holder|owner|license|and |in |of |law)|\(c\)|©).*$/i;
const add = (name, text) => {
  const lines = text.replace(/\r/g, "").replace(/[ \t]+$/gm, "").trim().split("\n"), short = lines.length < 60;
  const own = short ? lines.filter(line => holder.test(line)).map(line => line.trim()) : [], body = (short ? lines.filter(line => !holder.test(line)) : lines).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const key = body.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/^ ?(the )?mit license( mit)? /, "").trim();
  if (!key && !own.length) return false;
  if (!texts.has(key)) texts.set(key, { body, names: [] });
  texts.get(key).names.push([name, ...own].join("\n  "));
  return true;
};
async function get(url, sha) {
  for (let tries = 1; ; tries++) try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { "user-agent": "curl/8" } });
    if (answer.status === 404) return null;
    if (!answer.ok) throw Error(url + " " + answer.status);
    const bytes = Buffer.from(await answer.arrayBuffer());
    if (sha && createHash("sha256").update(bytes).digest("hex") !== sha) throw Error(url + " has another content");
    return bytes;
  } catch (error) { if (tries === 3) throw error; }
}
const all = async (list, then) => { const rest = [...list.entries()], out = []; await Promise.all(Array.from({ length: 12 }, async () => { for (let next; (next = rest.shift());) out[next[0]] = await then(next[1]); })); return out; };

/** The files with terms at the top of an archive or one folder below, and its Cargo.lock. */
async function unpack(bytes) {
  const folder = mkdtempSync(join(work, "x-")), file = folder + ".tar";
  writeFileSync(file, bytes);
  const { exited } = Bun.spawn(["tar", "xf", file, "-C", folder], { stderr: "ignore" });
  if (await exited) throw Error("tar");
  const [top] = readdirSync(folder), base = join(folder, top), names = readdirSync(base, { withFileTypes: true });
  const found = names.filter(entry => entry.isFile() && terms.test(entry.name) && !noTerms.test(entry.name)).map(({ name }) => name);
  for (const more of ["docs/FTL.TXT", "LICENSES/LGPL-2.1-or-later.txt"]) if (await Bun.file(join(base, more)).exists()) found.push(more);
  const lock = names.some(({ name }) => name === "Cargo.lock") ? readFileSync(join(base, "Cargo.lock"), "utf8") : "", read = found.sort().map(name => [name, readFileSync(join(base, name), "utf8")]);
  const says = names.some(({ name }) => name === "Cargo.toml") && readFileSync(join(base, "Cargo.toml"), "utf8").match(/^license = "(.*)"/m)?.[1];
  rmSync(folder, { recursive: true }); rmSync(file);
  return { read, lock, says };
}
/** Rust links these packages in. The list also has those for tests and for Windows. */
async function crates(lock, of) {
  const list = [...lock.matchAll(/name = "([^"]+)"\nversion = "([^"]+)"\nsource = "registry[^"]*"\nchecksum = "([^"]+)"/g)].filter(([, name]) => !/^(windows|winapi)/.test(name));
  await all(list, async ([, name, version, sha]) => {
    const { read, says } = await unpack(await get(`https://static.crates.io/crates/${name}/${name}-${version}.crate`, sha));
    if (!read.map(([, text]) => add(`${name} ${version} (Rust, in ${of})`, text)).some(Boolean)) without.push(`${name} ${version} (Rust, in ${of}, ${says})`);
  });
}
function write(file, title, sources) {
  const body = [...texts.values()].map(({ body, names }) => [[...new Set(names)].sort().join("\n"), body]).sort(([a], [b]) => a < b ? -1 : 1).map(entry => entry.join("\n\n"));
  const missing = without.length ? ["These have no file with terms at the top of their source, and here is what they say about themselves or where they are:\n" + without.sort().join("\n")] : [];
  writeFileSync(join(here, file), [`${title}\n\n${sources.join("\n")}`, ...body, ...missing].join("\n\n----\n\n") + "\n");
  console.log(file, texts.size, "texts", (Bun.file(join(here, file)).size / 1000).toFixed(), "kB. Without:", without.join(", "));
  texts.clear(); without.length = 0;
}

// Bun. Its own list names what is linked and what was ported. The build files have the commits.
const raw = (repo, ref, path) => get(`https://raw.githubusercontent.com/${repo}/${ref}/${path}`), at = Bun.revision;
const list = String(await raw("oven-sh/bun", at, "LICENSE.md")), linked = [];
for (const [, name] of String(await raw("oven-sh/bun", at, "scripts/build/deps/index.ts")).matchAll(/from "\.\/([\w-]+)\.ts"/g)) {
  const code = String(await raw("oven-sh/bun", at, `scripts/build/deps/${name}.ts`));
  const repo = code.match(/repo: "([^"]+)"/)?.[1], commit = code.match(/(?:_COMMIT|WEBKIT_VERSION) = "(?:autobuild-)?([0-9a-f]{40})"/)?.[1];
  if (repo && commit) linked.push({ repo, commit });
}
const names = ["LICENSE", "LICENSE.md", "LICENSE.txt", "license", "license.md", "LICENSE-MIT", "LICENSE-MIT.txt", "LICENSE.chrome", "COPYING", "COPYING.txt", "COPYING.LESSER", "LICENCE", "LICENSE.BSD", "LICENSE.TXT", "Copyright.txt", "NOTICE", "NOTICE.txt", "LICENSE-APACHE", "Source/JavaScriptCore/COPYING.LIB", "Source/WebCore/LICENSE-APPLE", "Source/WebCore/LICENSE-LGPL-2", "Source/WebCore/LICENSE-LGPL-2.1"];
const known = new Set(linked.map(({ repo }) => repo.split("/")[1].toLowerCase()));
const ported = [...new Set([...list.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)/g)].map(([, repo]) => repo))].filter(repo => !known.has(repo.split("/")[1].toLowerCase()));
const packages = [...new Set([...list.matchAll(/https:\/\/npmjs\.com\/package\/((?:@[\w.-]+\/)?[\w.-]+)/g)].map(([, name]) => name))];
await all([{ repo: "oven-sh/bun", commit: at }, ...linked, ...ported.map(repo => ({ repo, commit: "HEAD" }))], async ({ repo, commit }) => {
  const found = await Promise.all(names.filter(name => !name.includes("/") || /webkit/i.test(repo)).map(name => raw(repo, commit, name)));
  if (!found.map(text => text && add(`${repo}${commit === "HEAD" ? "" : " " + commit}`, String(text))).some(Boolean)) without.push("https://github.com/" + repo);
});
await all(packages, async name => {
  const { version, dist, license } = JSON.parse(await get(`https://registry.npmjs.org/${name}/latest`)), { read } = await unpack(await get(dist.tarball));
  if (!read.map(([, text]) => add(`${name} (npm)`, text)).some(Boolean)) without.push(`${name} ${version} (npm, ${license})`);
});
const lol = linked.find(({ repo }) => repo.endsWith("/lol-html"));
await crates(String(await raw(lol.repo, lol.commit, "c-api/Cargo.lock") ?? await raw(lol.repo, lol.commit, "Cargo.lock")), "lol-html");
writeFileSync(join(here, `bun-${Bun.version}.md`), list);
write(`bun-${Bun.version}.txt`, `The exact sources of the libraries in Bun ${Bun.version}, from its build files`, [{ repo: "oven-sh/bun", commit: at }, ...linked].map(({ repo, commit }) => `https://github.com/${repo}/archive/${commit}.tar.gz`));

// libvips. The list of its sources is checked by hand and belongs to the server too.
const file = readdirSync(join(root, "licenses")).find(name => name.startsWith("sharp-libvips-"));
const sources = [...readFileSync(join(root, "licenses", file), "utf8").matchAll(/^([0-9a-f]{64})\s+\S+\s+(\S+)$/gm)];
const archives = await all(sources.filter(([, , url]) => !url.endsWith(".patch")), async ([, sha, url]) => ({ url, ...await unpack(await get(url, sha)) }));
for (const { url, read } of archives) if (!read.map(([, text]) => add(url, text)).some(Boolean)) without.push(url);
for (const { url, lock } of archives) if (lock) await crates(lock, basename(url).replace(/\.tar.*/, ""));
write(file, "The terms of libvips and the libraries in it, from the sources in the list", []);
rmSync(work, { recursive: true });
