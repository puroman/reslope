import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";

/** The web app's utilities. A test bundle has none, because only the app's own build runs Tailwind. */
export async function tailwindStyles() {
  const output = await build({ configFile: false, logLevel: "silent", plugins: [tailwindcss()],
    build: { write: false, minify: false, rolldownOptions: { input: path.resolve("apps/web/src/tailwind.css") } } });
  const { output: files } = (Array.isArray(output) ? output[0] : output) as { output: { fileName: string; source?: string }[] };
  return files.find(file => file.fileName.endsWith(".css"))!.source!;
}
