/**
 * Puts everything that a library on this computer needs into one folder, for the computer it runs on: apps/desktop/parts/dist/local.
 * It lies beside the app's archive, because programs cannot start from inside. The versions come from where they are already kept:
 * Bun from packageManager, PostgreSQL from postgres/build.sh, libarchive from reader.sh, everything else from the lockfile.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { check, list, nativePackages } from "./files.mjs";

const here = import.meta.dirname, desktop = dirname(here), root = resolve(desktop, "../.."), to = join(here, "dist/local");
process.chdir(root);
const run = (command, ...values) => execFileSync(command, values, { stdio: "inherit" });
const read = path => readFileSync(path, "utf8").trim();
const copy = (from, path) => cpSync(from, join(to, path), { recursive: true, dereference: true });
/** Builds it again only after a change of what it is made from. */
function built(result, script, ...sources) {
  const fresh = existsSync(result) && [script, ...sources].every(source => statSync(source).mtimeMs <= statSync(result).mtimeMs);
  if (!fresh) run("sh", script);
  return result;
}

const { version: release, packageManager } = JSON.parse(read("package.json")), bun = packageManager.replace("bun@", "");
if (Bun.version !== bun) throw Error(`This has to run with Bun ${bun}, which goes into the folder. It runs with ${Bun.version}.`);

const reader = built(join(here, "dist/reader"), join(here, "reader.sh"), "scripts/archive/reader.c");
const postgres = read(join(desktop, "postgres/build.sh")).match(/^version=(\S+)$/m)[1];
const archive = `postgresql-${postgres}-${process.platform}-${process.arch}.tar.xz`;
built(join(desktop, "postgres/out", archive), join(desktop, "postgres/build.sh"));
const sum = new Bun.CryptoHasher("sha256").update(readFileSync(join(desktop, "postgres/out", archive))).digest("hex");
if (read(join(desktop, "postgres/out", archive + ".sha256")) !== `${sum}  ${archive}`) throw Error(archive + " does not have the SHA-256 that is written beside it");
run(process.execPath, "run", "--silent", "build");

rmSync(to, { recursive: true, force: true });
mkdirSync(join(to, "bin"), { recursive: true });
mkdirSync(join(to, "postgres"));
copy(realpathSync(process.execPath), "bin/bun");
copy(reader, "bin/reader");
copy(built(join(desktop, "keeper/out/keeper"), join(desktop, "keeper/build.sh"), join(desktop, "keeper/keeper.c")), "bin/keeper");
for (const name of readdirSync(join(to, "bin"))) chmodSync(join(to, "bin", name), 0o755);
run("tar", "xf", join(desktop, "postgres/out", archive), "-C", join(to, "postgres"), "--strip-components", "1");

// The server and the web app in one file. Outside stay the packages with a library or a worker of their own.
// pdf.js can use @napi-rs/canvas to draw. The server only reads text, so that one (29 MB) stays out.
const bundle = await Bun.build({
  entrypoints: ["scripts/local-server.mjs"], outdir: join(to, "server/app/local"), naming: "[name].mjs", target: "bun", minify: true, metafile: true,
  external: ["sharp", "pdfjs-dist"], define: { "process.env.NODE_ENV": '"production"' },
});
if (!bundle.success) throw new AggregateError(bundle.logs, "The server cannot be bundled");
// What agents start. The list of tools lies where `reslope mcp` looks for it from there.
const bridge = await Bun.build({ entrypoints: ["scripts/agent-bridge.mjs"], outdir: join(to, "server/app/local"), naming: "[name].mjs", target: "bun", minify: true, metafile: true });
if (!bridge.success) throw new AggregateError(bridge.logs, "The bridge for agents cannot be bundled");
copy("cli/src/mcp-tools.json", "server/app/src/mcp-tools.json");
copy("apps/web/dist/client", "server/app/client");
const outside = ["sharp", "detect-libc", "semver", "@img/colour", ...nativePackages];
for (const name of outside) copy("node_modules/" + name, "server/app/node_modules/" + name);
rmSync(join(to, "server/app/node_modules/sharp/src"), { recursive: true });
for (const file of ["package.json", "LICENSE", "legacy/build/pdf.mjs", "legacy/build/pdf.worker.mjs"]) copy("node_modules/pdfjs-dist/" + file, "server/app/node_modules/pdfjs-dist/" + file);
// The server reads these from the folder it works in.
for (const path of ["public/vendor/pdfjs", "public/brand/og-badge.png", "public/icon.png", "src/content", "skills/reslope/SKILL.md"]) copy(path, "server/" + path);
writeFileSync(join(to, "version.json"), JSON.stringify({ release, bun, postgres }) + "\n");

// The notices of everything in the folder. The texts for one version of Bun and libvips fail to be found after a change of it, so somebody looks again: licenses/gather.mjs.
const bundled = [bundle, bridge].flatMap(({ metafile }) => Object.keys(metafile.inputs)).map(path => path.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean);
const packages = [...new Set([...bundled, ...outside.map(name => "node_modules/" + name), "node_modules/pdfjs-dist"])].sort();
const libvips = JSON.parse(read(`node_modules/${nativePackages[1]}/package.json`)).version;
const { packageNotices } = await import(join(root, "scripts/runtime-notices.mjs"));
const pdfTerms = readdirSync("public/vendor/pdfjs", { recursive: true }).filter(path => /(^|\/)LICENSE/.test(path)).sort();
const notices = [
  ["Reslope and its web app", read("apps/web/dist/client/THIRD-PARTY.txt")],
  ["Bun " + bun, read(join(here, `licenses/bun-${bun}.md`)), "The GNU Lesser General Public License, for the parts of WebKit and for TinyCC in Bun", read(join(here, "licenses/LGPL-2.1")), read(join(here, `licenses/bun-${bun}.txt`))],
  ["The sources of libvips and the libraries in it", read(`licenses/sharp-libvips-${libvips}.txt`), read(join(here, `licenses/sharp-libvips-${libvips}.txt`))],
  ["PostgreSQL " + postgres, read(join(to, "postgres/LICENSE.txt"))],
  ["The archive reader", read(join(here, "dist/reader.txt")) || "It uses the libarchive of macOS."],
  ...pdfTerms.map(path => ["PDF.js: " + path, read("public/vendor/pdfjs/" + path)]),
  ["Packages of the server", ...packageNotices(packages, join(here, "licenses"))],
].map(texts => texts.join("\n\n--------\n\n"));
writeFileSync(join(to, "LICENSES.txt"), notices.join("\n\n================\n\n") + "\n");
rmSync(join(to, "postgres/LICENSE.txt"));

const faults = check(to, root);
const files = list(to), megabytes = part => (files.filter(({ path }) => path.startsWith(part)).reduce((sum, { size }) => sum + size, 0) / 1e6).toFixed(1).padStart(7) + " MB";
writeFileSync(join(here, "dist/files.txt"), files.map(({ path, size }) => `${size}\t${path}\n`).join(""));
for (const part of ["bin/bun", "bin/reader", "bin/keeper", "postgres/", "server/app/local/", "server/app/client/", "server/app/node_modules/", "server/public/", "LICENSES.txt", ""]) console.log(megabytes(part), part || `together, ${files.length} files`);
if (faults.length) throw Error("The folder is not as expected (parts/files.mjs):\n" + faults.join("\n"));
