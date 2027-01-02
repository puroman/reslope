/** The command `reslope` inside the app: scripts/app-cli.mjs in one file. On macOS and Linux the Bun of the library runs it. The app for Windows has no library, so there it is a program of its own. */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

/** As the command line starts itself: cli/bin/reslope.js. Somebody else's project must not change what runs. */
const starter = `#!/bin/sh
# The command line of the Reslope app, with the app's own Bun.
at=$0
while [ -L "$at" ]; do
  to=$(readlink "$at")
  case $to in /*) at=$to ;; *) at=$(dirname "$at")/$to ;; esac
done
here=$(cd "$(dirname "$at")/.." && pwd -P) || exit 1
exec "$here/../local/bin/bun" --no-env-file --config=/dev/null --tsconfig-override=/dev/null "$here/lib/reslope.mjs" "$@"
`;

/** Writes the new folder `to`. */
export async function commandLine(to, root, release) {
  const windows = process.platform === "win32", licenses = join(root, "apps/desktop/parts/licenses");
  // Without these, Bun would take another version of them from the repository.
  if (!existsSync(join(root, "cli/node_modules/commander"))) throw Error("The packages of the command line are not there. Run this first: bun install --cwd cli");
  /** One file finds nothing beside it, so what the command line reads there is inside. */
  const inside = { name: "inside", setup(build) {
    build.onLoad({ filter: /[\\/]cli[\\/]src[\\/][\w-]+\.ts$/ }, async ({ path }) => {
      const text = await readFile(path, "utf8"), pieces = text.split(/readFileSync\((?:new URL\("([^"]+)", import\.meta\.url\)|path), "utf8"\)/);
      let contents = pieces[0];
      for (let n = 1; n < pieces.length; n += 2) {
        const name = pieces[n] ?? text.match(/const path = new URL\("([^"]+)", import\.meta\.url\)/)?.[1];
        contents += (name ? JSON.stringify(await readFile(join(dirname(path), name), "utf8")) : 'readFileSync(path, "utf8")') + pieces[n + 1];
      }
      return { contents, loader: "ts" };
    });
  } };
  await mkdir(join(to, "bin"), { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(root, "scripts/app-cli.mjs")], target: "bun", minify: true, metafile: true, plugins: [inside], define: { RESLOPE_RELEASE: JSON.stringify(release) },
    ...windows ? { compile: { outfile: join(to, "bin/reslope.exe"), autoloadDotenv: false, autoloadBunfig: false, autoloadTsconfig: false, autoloadPackageJson: false, windows: { title: "Reslope command line", publisher: "Reslope", version: release + ".0", description: "Reslope command line", copyright: "" } } }
      : { outdir: join(to, "lib"), naming: "reslope.mjs" },
  });
  if (!built.success) throw new AggregateError(built.logs, "The command line cannot be bundled");
  if (!windows) {
    await writeFile(join(to, "bin/reslope"), starter);
    await chmod(join(to, "bin/reslope"), 0o755);
  }
  const packages = [...new Set(Object.keys(built.metafile.inputs).map(path => path.replaceAll("\\", "/").match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean))].sort();
  const { packageNotices } = await import(pathToFileURL(join(root, "scripts/runtime-notices.mjs")).href), text = name => readFile(join(licenses, name), "utf8");
  const bun = windows ? await Promise.all([`bun-${Bun.version}.md`, "LGPL-2.1", `bun-${Bun.version}.txt`].map(text)) : [];
  await writeFile(join(to, "LICENSES.txt"), [...bun, ...packageNotices(packages)].join("\n\n--------\n\n") + "\n");
}
