import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { basename, resolve } from "node:path";

const from = resolve(import.meta.dirname, "../node_modules/pdfjs-dist");
// Stored documents load these exact URLs inside the preview frame.
const into = resolve(import.meta.dirname, "../public/vendor/pdfjs");
const { version } = JSON.parse(readFileSync(resolve(from, "package.json"), "utf8"));
const [major, minor, patch] = version.split(".").map(Number);
const stamp = new Date(Date.UTC(2020, 0, 1, 0, 0, major * 1e6 + minor * 1e4 + patch));

rmSync(into, { force: true, recursive: true });
mkdirSync(into, { recursive: true });
// The viewer needs fonts, character maps and colour profiles, and leaves PDF scripting off.
// The legacy build also runs in browsers and web views that are a year or more old.
for (const file of ["LICENSE", "legacy/build/pdf.min.mjs", "legacy/build/pdf.worker.min.mjs", "cmaps", "standard_fonts", "wasm", "iccs"]) {
  cpSync(resolve(from, file), resolve(into, basename(file)), {
    recursive: true, filter: source => file !== "wasm" || !source.includes("quickjs-eval."),
  });
}
// Use the same ETags on every server running this version.
for (const path of ["", ...readdirSync(into, { recursive: true })]) utimesSync(resolve(into, path), stamp, stamp);
console.log(`[sync-pdfjs] vendored pdfjs-dist@${version} into ${into} (mtimes pinned to ${stamp.toISOString()})`);
