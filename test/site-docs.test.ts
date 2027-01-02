// docs/SITES.md and SELFHOST.md show commands and a rules file. People and agents copy them, so they must exist as written.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SITE_SCOPES } from "@reslope/contracts/site-operations";
import { flagOf, siteOperations } from "../cli/src/sites.js";
import { checkSite } from "@/lib/site-rules";

const guide = readFileSync("docs/SITES.md", "utf8");
const groups = new Set(siteOperations.flatMap(({ cli }) => cli.split(" ").map((_, index, words) => words.slice(0, index + 1).join(" "))));

describe("the guide for sites", () => {
  it("names commands and options that exist", () => {
    for (const text of [guide, readFileSync("SELFHOST.md", "utf8")]) {
      for (const [whole, line] of text.replaceAll(/\\?\n(?:\s|> )*/g, " ").matchAll(/\breslope ((?:sites|grants|reports|admin (?:domains|workspaces|plugins|grants|sites-policy)) [^`\n]*)/g)) {
        const words = line.split(/\s+/), found = siteOperations.filter(({ cli }) => line === cli || line.startsWith(cli + " ")).sort((a, b) => b.cli.length - a.cli.length)[0];
        if (!found) { expect(groups, whole).toContain(words.slice(0, words.findIndex(word => word.startsWith("-"))).join(" ")); continue; }
        const known = ["--json", "--help", "--out", ...Object.keys(found.properties).flatMap(name => name === "expiresInDays" ? ["--expires"] : [flagOf(name), "--no-" + flagOf(name).slice(2)])];
        for (const [flag] of line.replace(/#.*$|'[^']*'/g, "").matchAll(/(?<=\s)--[a-z-]+/g)) expect(known, whole).toContain(flag);
        for (const name of found.required) if (found.properties[name].type !== "boolean" && !found.address.includes(name) && name !== found.file && name !== found.folder && line.includes("--")) expect(line, whole).toContain(flagOf(name));
      }
    }
  });

  it("explains every scope, and its rules file passes the check", async () => {
    for (const scope of SITE_SCOPES) expect(guide).toContain("`" + scope + "`");
    const rules = /```json\n(\{\n {2}"\$schema"[\s\S]*?)\n```/.exec(guide)![1], page = /```html\n([\s\S]*?)\n```/.exec(guide)![1];
    const files: Record<string, string> = { "reslope.site.json": rules, "public/index.html": "<h1>Hi</h1>", "public/assets/a.css": "a{}" };
    for (const name of ["article", "list", "404"]) files[`templates/${name}.html`] = page;
    const site = await checkSite("docs", rules, Object.keys(files), async path => files[path] === undefined ? null : Buffer.from(files[path]));
    expect(site.routes.length).toBe(4);
  });
});
