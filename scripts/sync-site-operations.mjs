import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { pathFields, siteOperations } from "../packages/contracts/src/site-operations.ts";

// The published command line cannot depend on a workspace package, so it carries the list of operations as data.
const file = path => new URL("../" + path, import.meta.url);
const commands = siteOperations.map(({ name, summary, method, path, cli, input, person, scopes, destructive, file: source, folder, secret, prints }) => {
  const { properties = {}, required = [] } = z.toJSONSchema(input, { io: "input" });
  return { name, summary, method, path, cli, person, scopes, ...(destructive && { destructive }), ...(source && { file: source }), ...(folder && { folder }), ...(secret && { secret }), ...(prints && { prints }), address: pathFields({ path }), properties, required };
});
writeFileSync(file("cli/src/site-operations.json"), JSON.stringify(commands, null, 1) + "\n");

/** Replaces what stands between the two marks. The rest of the file is written by hand. */
function section(path, [start, end], text) {
  const old = readFileSync(file(path), "utf8"), from = old.indexOf(start), to = old.indexOf(end);
  if (from < 0 || to < from) throw new Error(`${path} needs the marks "${start}" and "${end}"`);
  writeFileSync(file(path), old.slice(0, from + start.length) + "\n" + text + "\n" + old.slice(to));
}
const who = ({ person }) => ({ manager: "site owner", admin: "server admin", member: "site owner", open: "anyone" })[person];
const tool = ({ method }) => method === "GET" ? "reslope_sites_read" : "reslope_sites_write";
section("cli/test/abilities.txt", ["# sites:start", "# sites:end"],
  siteOperations.map(operation => `${who(operation)} | ${operation.summary.split(/\. |\.$/)[0]} | ${operation.method} ${operation.path} | ${operation.cli} | ${tool(operation)}`).join("\n"));
const rights = ({ scopes, option, person, managed }) => [
  ...scopes.map(scope => "`" + scope + "`" + (option ? " with `" + option + "`" : "")),
  { manager: "management credential", admin: "server administrator", member: managed ? "management credential" : "the owner in person", open: "no account" }[person],
].join(", ");
section("docs/API.md", ["<!-- sites:start -->", "<!-- sites:end -->"],
  ["| Address | What it does | Who |", "| --- | --- | --- |", ...siteOperations.map(operation => `| \`${operation.method} ${operation.path.replace(/\{(\w+)\}/g, "<$1>")}\` | ${operation.summary} | ${rights(operation)} |`)].join("\n"));
