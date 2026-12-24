import { readFileSync, writeFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const client = new URL(`apps/web/dist/${process.argv[2] ?? "client"}/`, root);
const read = path => readFileSync(new URL(path, root), "utf8").trim();
const bundled = JSON.parse(read(new URL("licenses.json", client)));
if (!bundled.length) throw Error("No bundled dependency licenses");
const sections = ["LICENSE", "NOTICE", "licenses/shadcn-ui.txt", "licenses/t3code.txt", "licenses/coss-ui.txt", "node_modules/inter-ui/LICENSE.txt"].map(read);
for (const { name, version, identifier, text } of bundled) {
  if (!text?.trim()) throw Error("Missing license for " + name);
  sections.push(name + "@" + version + " (" + identifier + ")\n\n" + text.trim());
}
writeFileSync(new URL("THIRD-PARTY.txt", client), sections.join("\n\n--------\n\n") + "\n");
