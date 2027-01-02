import { copyFile, cp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const at = path => join(import.meta.dirname, path);
const icons = ["arrow-left", "check", "chevron-down", "chevron-left", "chevron-right", "chevrons-up-down", "circle", "circle-alert", "circle-arrow-up", "circle-check", "circle-x", "cloud-off", "copy", "ellipsis", "globe",
  "info", "key-round", "laptop", "loader-circle", "lock", "lock-open", "log-out", "maximize-2", "message-circle", "monitor", "panel-left", "plus", "rotate-ccw-clock", "server", "settings", "share", "trash", "triangle-alert", "user-plus", "user-round-check", "users", "x"];

/** Bundles the main process, which Electron runs with its own Node.js, and the app's own view with its preload script. Adds the web interface. Returns the folders of the packages in the code of the app itself. */
export async function build() {
  await rm(at("dist"), { recursive: true, force: true });
  const drawings = await Promise.all(icons.map(async name => [name, (await import(`lucide-react/dist/esm/icons/${name}.mjs`)).__iconData.node]));
  const main = await Bun.build({ entrypoints: [at("src/main.ts")], outdir: at("dist"), target: "node", format: "esm", external: ["electron"], metafile: true });
  // A preload script in Chromium's sandbox has to be CommonJS.
  await Bun.build({ entrypoints: [at("src/app/preload.ts")], outdir: at("dist/app"), target: "node", format: "cjs", external: ["electron"], naming: "[name].cjs" });
  await Bun.build({ entrypoints: [at("src/app/page.ts")], outdir: at("dist/app"), target: "browser", format: "iife",
    define: { ICONS: JSON.stringify(Object.fromEntries(drawings)) } });
  for (const name of ["index.html", "app.css"]) await copyFile(at("src/app/" + name), at("dist/app/" + name));
  for (const name of ["tokens.css", "window.css"]) await copyFile(fileURLToPath(import.meta.resolve("@reslope/ui/design/" + name)), at("dist/app/" + name));
  const styles = await Promise.all([at("dist/app/tokens.css"), at("dist/app/window.css"), at("src/app/returned.css")].map(path => readFile(path, "utf8")));
  await writeFile(at("dist/app/returned.html"), (await readFile(at("src/app/returned.html"), "utf8")).replace("<style></style>", () => `<style>${styles.join("")}</style>`));
  await copyFile(at("../../node_modules/inter-ui/variable/InterVariable.woff2"), at("dist/app/InterVariable.woff2"));
  const web = Bun.spawnSync([process.execPath, "run", "build:desktop"], { cwd: at("../web"), stdout: "ignore", stderr: "pipe" });
  if (!web.success) throw new Error("The web interface was not built\n" + web.stderr);
  await cp(at("../web/dist/desktop"), at("dist/interface"), { recursive: true });
  return [...new Set(Object.keys(main.metafile.inputs).map(path => path.replaceAll("\\", "/").match(/(node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean))].sort();
}
