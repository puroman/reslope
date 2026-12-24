import { copyFile } from "node:fs/promises";
import { join } from "node:path";

const at = path => join(import.meta.dirname, path);

/** Bundles the main process, which Electron runs with its own Node.js. */
export async function build() {
  await Bun.build({ entrypoints: [at("src/main.ts")], outdir: at("dist"), target: "node", format: "esm", external: ["electron"] });
  await copyFile(at("src/no-server.html"), at("dist/no-server.html"));
}
