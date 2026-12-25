/** What the folder of parts may hold, and the check of it. A new file, a lost one or a much larger one has to be a decision. */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const { platform, arch } = process, mac = platform === "darwin", library = mac ? "dylib" : "so";
/** The keeper is in #391. With it in main, this becomes true. */
export const withKeeper = false;
export const nativePackages = [`@img/sharp-${platform}-${arch}`, `@img/sharp-libvips-${platform}-${arch}`];

const packages = "server/app/node_modules/", shared = "postgres/share/postgresql/", pdf = "server/public/vendor/pdfjs/";
/** [path, how many files, how many kB they may have together]. With / at its end it is a folder, without what has a line of its own. */
const expected = [
  ["LICENSES.txt", 1, 1500],
  ["version.json", 1, 1],
  ["bin/bun", 1, mac ? 140_000 : arch === "x64" ? 165_000 : 150_000],
  ["bin/reader", 1, 1500],
  ...withKeeper ? [["bin/keeper", 1, 100]] : [],
  ["postgres/bin/initdb", 1, 400],
  ["postgres/bin/postgres", 1, 12_000],
  [`postgres/lib/${mac ? "libpq.5.dylib" : "libpq.so.5"}`, 1, 500],
  [`postgres/lib/postgresql/dict_snowball.${library}`, 1, 1000],
  [`postgres/lib/postgresql/plpgsql.${library}`, 1, 400],
  // postgres.test.mts names these.
  [shared, 13, 1600],
  [shared + "timezone/", 598, 500],
  [shared + "timezonesets/", 13, 100],
  [shared + "tsearch_data/", 24, 40],
  ["server/app/local/local-server.mjs", 1, 6500],
  // The build gives the files of the web app new names, and more or fewer of them.
  ["server/app/client/", null, 5000],
  [packages + "sharp/", 33, 900],
  [`${packages}${nativePackages[0]}/`, 5, 700],
  [`${packages}${nativePackages[1]}/`, 6, 21_000],
  [packages + "@img/colour/", 6, 100],
  [packages + "detect-libc/", 8, 40],
  [packages + "semver/", 54, 200],
  [packages + "pdfjs-dist/", 4, 4500],
  [pdf, 201, 6000],
  ["server/public/brand/og-badge.png", 1, 10],
  ["server/public/icon.png", 1, 10],
  ...["agent-guide.md", "agent-instructions.md", "llms.txt", "preview-skill.md", "preview-template.html", "publish-skill.md"].map(name => ["server/src/content/" + name, 1, 100]),
  ["server/skills/reslope/SKILL.md", 1, 20],
];

/** All files below the folder, with their sizes. */
export const list = folder => readdirSync(folder, { recursive: true }).sort().map(path => ({ path, stat: lstatSync(join(folder, path)) }))
  .filter(({ stat }) => !stat.isDirectory()).map(({ path, stat }) => ({ path, size: stat.size, link: stat.isSymbolicLink() }));

/** The processor that a program or library is for, or nothing for another file. */
function processorOf(bytes) {
  if (bytes.length < 20) return;
  const magic = bytes.readUInt32BE(0);
  if (magic === 0x7f454c46) return { 62: "linux x64", 183: "linux arm64" }[bytes.readUInt16LE(18)] ?? "another processor";
  if (magic === 0xcffaedfe) return { 0x0100000c: "darwin arm64", 0x01000007: "darwin x64" }[bytes.readUInt32LE(4)] ?? "another processor";
  // 32 bits, several processors in one file, Windows.
  if ([0xcefaedfe, 0xcafebabe, 0xcafebabf].includes(magic) || bytes.readUInt16BE(0) === 0x4d5a) return "another processor";
}

const tool = (...values) => execFileSync(values[0], values.slice(1), { encoding: "utf8", maxBuffer: 1 << 28 });
const all = (text, pattern) => [...text.matchAll(pattern)].map(([, found]) => found);
/** What a program or library asks of the system. */
const needs = mac ? file => {
  const commands = tool("otool", "-l", file);
  return {
    libraries: all(tool("otool", "-L", file), /^\t(.+?) \(/gm).filter(used => basename(used) !== basename(file)), // The first line of a library is itself.
    paths: all(commands, /cmd LC_RPATH\n.*\n\s+path (.+) \(offset/g),
    system: Math.max(...all(commands, /minos (\d+)/g).map(Number)), oldest: 13, name: "macOS ",
    ownLibrary: used => /^\/(usr\/lib|System\/Library)\//.test(used),
  };
} : file => {
  const dynamic = tool("readelf", "-d", file);
  return {
    libraries: all(dynamic, /\(NEEDED\).*\[(.+)\]/g),
    paths: all(dynamic, /\((?:RUNPATH|RPATH)\).*\[(.+)\]/g).flatMap(paths => paths.split(":")),
    system: Math.max(0, ...all(tool("readelf", "-V", file), /GLIBC_2\.(\d+)/g).map(Number)), oldest: 34, name: "glibc 2.",
    // The two of GCC come with every desktop. sharp uses them.
    ownLibrary: used => /^(lib(c|m|dl|pthread|resolv|rt|gcc_s|stdc\+\+)|ld-linux[-\w]*)\.so\.\d+$/.test(used),
  };
};

/** Says what is wrong with the folder. `root` is the checkout it was made in, which nothing in it may know. */
export function check(folder, root) {
  const faults = [], files = list(folder), groups = expected.map(([path, count, most]) => ({ path, count, most, found: [] }));
  const byLength = groups.toSorted((a, b) => b.path.length - a.path.length);
  for (const file of files) {
    const group = byLength.find(({ path }) => path.endsWith("/") ? file.path.startsWith(path) : file.path === path);
    // One hidden file is right: the server finds the scripts of the web app in it.
    if (/(^|\/)\./.test(file.path) && file.path !== "server/app/client/.vite/manifest.json") faults.push(`${file.path}: a hidden file`);
    else if (group && !file.link) group.found.push(file);
    else faults.push(`${file.path}: not in the list${file.link ? ", a link" : ""}`);
  }
  for (const { path, count, most, found } of groups) {
    const size = Math.ceil(found.reduce((sum, file) => sum + file.size, 0) / 1000);
    if (count === null ? !found.length : found.length !== count) faults.push(`${path}: ${found.length} files, not ${count ?? "one or more"}`);
    if (size > most) faults.push(`${path}: ${size} kB, more than ${most}`);
  }
  for (const { path, link } of files) {
    if (link) continue;
    const file = join(folder, path), bytes = readFileSync(file), processor = processorOf(bytes);
    if (bytes.includes(root + "/")) faults.push(`${path}: has the path of the checkout in it`);
    if (!processor) continue;
    if (processor !== `${platform} ${arch}`) { faults.push(`${path}: for ${processor}`); continue; }
    const { libraries, paths, system, oldest, name, ownLibrary } = needs(file);
    if (system > oldest) faults.push(`${path}: needs ${name}${system}, more than ${name}${oldest}`);
    const beside = place => resolve(place.replace(/^(\$ORIGIN|@loader_path|@executable_path)(?=\/|$)/, dirname(file)));
    for (const place of paths) if (!/^(\$ORIGIN|@loader_path|@executable_path)(\/|$)/.test(place)) faults.push(`${path}: looks for libraries in ${place}`);
    for (const used of libraries) {
      const places = used.startsWith("@rpath/") || !mac ? paths.map(place => join(beside(place), used.replace("@rpath/", ""))) : [beside(used)];
      if (!ownLibrary(used) && !places.some(place => place.startsWith(resolve(folder) + "/") && existsSync(place))) faults.push(`${path}: uses ${used}, which is not in the folder or the system`);
    }
  }
  return faults;
}
