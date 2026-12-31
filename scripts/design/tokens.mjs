import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tint } from "../../apps/desktop/src/app/tint.ts";
import { checkDesktop, generate } from "./palette.mjs";

const design = new URL("../../packages/ui/design/", import.meta.url);

function main(check) {
  const { files, contrastFailures } = generate();
  if (check) contrastFailures.push(...checkDesktop(tint));
  if (contrastFailures.length) throw new Error(contrastFailures.join("\n"));
  if (!check) mkdirSync(design, { recursive: true });
  for (const [file, css] of Object.entries(files)) {
    const path = new URL(file, design);
    if (check) {
      if (readFileSync(path, "utf8") !== css) {
        console.error(`${file} has drifted. Run bun scripts/design/tokens.mjs.`);
        process.exitCode = 1;
      }
    } else {
      writeFileSync(path, css);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.includes("--check"));
}
