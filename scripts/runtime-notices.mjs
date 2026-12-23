import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { relative } from "node:path";

const target = process.argv[2];
if (!["api", "web", "cli"].includes(target)) throw Error("Expected api, web or cli");
const read = path => readFileSync(path, "utf8").trim();
const groups = new Map();
const missing = [];
const installed = Object.values(JSON.parse(execFileSync(process.execPath, ["pm", "licenses", "--json", "--prod"], { encoding: "utf8" }))).flat();
for (const dir of installed.flatMap(item => item.paths).map(path => relative(process.cwd(), path)).sort()) {
  if (!dir.includes("node_modules/")) continue;
  const { name, version, license } = JSON.parse(read(dir + "/package.json"));
  const files = readdirSync(dir, { withFileTypes: true })
    .filter(f => f.isFile() && /^(licen[sc]e|copying|notice|copyright)([._-]|$)/i.test(f.name))
    .map(f => dir + "/" + f.name).sort();
  const texts = files.map(read);
  if (name === "pg-types" || name === "pgpass") {
    const terms = read(dir + "/README.md").match(/Copyright \(c\)[\s\S]*$/)?.[0];
    if (!terms?.includes("Permission is hereby granted")) throw Error(name);
    texts.push(terms);
  }
  if (name.startsWith("@img/sharp-libvips-") || name === "@img/sharp-wasm32") {
    texts.push(read(dir + "/README.md"), read(dir + "/versions.json"),
      read("/usr/share/common-licenses/LGPL-3"), read("/usr/share/common-licenses/GPL-3"));
  }
  if (name.startsWith("@napi-rs/canvas-") && !texts.length) texts.push(read("node_modules/@napi-rs/canvas/LICENSE"));
  if (name.startsWith("@aws-sdk/") && license === "Apache-2.0" && !texts.length)
    texts.push(read("node_modules/@aws-sdk/client-s3/LICENSE"));
  if (name === "@posthog/browser-common")
    texts.push(read("node_modules/@posthog/core/LICENSE"), read(dir + "/dist/utils/uuidv7.js.LICENSE.txt"));
  const body = texts.join("\n\n");
  if (!body) missing.push(name);
  if (!groups.has(body)) groups.set(body, new Set());
  groups.get(body).add(name + "@" + version + " (" + (license || "see terms") + ")");
}
if (missing.length || !groups.size) throw Error("Check package licenses: " + missing.join(", "));
const sections = Array.from(groups, ([body, names]) => [...names].sort().join("\n") + "\n\n" + body);
writeFileSync(target === "cli" ? "THIRD-PARTY.txt" : "RUNTIME-NOTICES.txt",
  "Reslope " + target + " production dependencies\n\n" + sections.join("\n\n--------\n\n") + "\n");
