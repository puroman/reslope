import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import { tint } from "../../apps/desktop/src/app/tint.ts";
import { checkDesktop, checkPairs, generate } from "../../packages/contracts/src/look.mjs";

const design = new URL("../../packages/ui/design/", import.meta.url);

/** Marketing names the text for each background with an -ink suffix. Dark inherits the scene and terminal colors. */
export function checkWebsite(css) {
  const light = {}, dark = {};
  postcss.parse(css).walkRules(":root", rule => {
    const parent = rule.parent;
    const overrides = parent.name === "media" && /prefers-color-scheme\s*:\s*dark/.test(parent.params);
    if (!overrides && parent.type !== "root") return;
    rule.walkDecls(/^--mkt-/, ({ prop, value }) => {
      (overrides ? dark : light)[prop] = value;
    });
  });
  if (!Object.keys(dark).length) throw new Error("Missing dark website palette");
  return [light, { ...light, ...dark }].flatMap((colors, index) => {
    const inks = Object.keys(colors).filter(key => key.endsWith("-ink"));
    if (!inks.length) throw new Error("Missing website ink colors");
    const pairs = inks.map(key => [key, key.slice(0, -4)]);
    pairs.push(["--mkt-terminal-word", "--mkt-terminal"], ["--mkt-terminal-quiet", "--mkt-terminal"]);
    return checkPairs(index === 0 ? "Website light" : "Website dark", colors, pairs);
  });
}

function main(check) {
  const { files, server, contrastFailures } = generate();
  if (check) {
    const marketing = readFileSync(new URL("marketing.css", design), "utf8");
    contrastFailures.push(...checkDesktop(tint), ...checkWebsite(marketing));
  }
  if (contrastFailures.length) throw new Error(contrastFailures.join("\n"));
  if (!check) mkdirSync(design, { recursive: true });
  const outputs = Object.entries(files).map(([file, contents]) => [new URL(file, design), contents]);
  outputs.push([new URL("../../src/lib/server-tokens.generated.json", import.meta.url), server]);
  for (const [path, contents] of outputs) {
    if (check) {
      if (readFileSync(path, "utf8") !== contents) {
        console.error(`${fileURLToPath(path)} has drifted. Run bun scripts/design/tokens.mjs.`);
        process.exitCode = 1;
      }
    } else {
      writeFileSync(path, contents);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.includes("--check"));
}
