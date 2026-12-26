// Builds the app's own page around an artifact into one text, `src/artifact-page.ts`. Run it after a change in `frame/`,
// `packages/artifact-host` or what that uses. A test says when it was forgotten.
//   bun run frame
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const file = name => fileURLToPath(new URL(`../${name}`, import.meta.url));
export const built = file("src/artifact-page.ts");

export async function build() {
  const { outputs: [output] } = await Bun.build({ entrypoints: [file("frame/page.ts")], target: "browser", format: "iife", minify: true });
  const script = (await output.text()).trim(), style = (await readFile(file("frame/page.css"), "utf8")).trim();
  if (/<\/script|<!--/i.test(script)) throw new Error("This script would end inside the page");
  const hash = text => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
  // What opens another app loads nothing. Without these the policy's refusal would take the artifact's place, and its sandbox refuses them anyway.
  const otherApps = "tel: sms: mailto: geo: intent: market:";
  const policy = `default-src 'none'; script-src ${hash(script)}; style-src ${hash(style)}; frame-src PREVIEWS ${otherApps}; base-uri 'none'; form-action 'none'`;
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">`
    + `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>${style}</style></head>`
    + `<body><iframe sandbox="allow-scripts allow-forms allow-modals"></iframe><i></i><script>${script}</script></body></html>`;
  return `// Built from frame/ with "bun run frame". Do not change it here.\nexport default ${JSON.stringify(page)};\n`;
}

if (import.meta.main) {
  const text = await build();
  await writeFile(built, text);
  console.log(`${built}: ${Math.round(text.length / 1000)} kB, ${Math.round(Bun.gzipSync(text).length / 1000)} kB compressed`);
}
