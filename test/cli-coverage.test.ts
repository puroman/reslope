import { globSync, readFileSync, writeFileSync } from "node:fs";
import { dataMcpTools, mcpTools, siteMcpTools } from "@reslope/contracts/mcp-tools";
import { expect, it } from "vitest";
import { definitions } from "@/lib/administration/policy";
import { routes } from "./fixtures/page-routes";
import { meanings, signIn } from "../cli/src/admin-config";
import { buildProgram } from "../cli/src/cli";
import { powerFor } from "../cli/src/powers";
import { listedAddresses } from "./fixtures/api-contract";

const TABLE = "cli/test/abilities.txt", GAPS = "cli/test/ability-gaps.txt", PAGE = "docs/CLI-COVERAGE.md";

// What gives an agent more power needs a person. The owner approved these nine; each stands for one ability.
const exceptions: Record<string, string> = {
  E1: "A token could otherwise create more tokens.",
  E2: "A token could otherwise let more programs in.",
  E3: "The identity provider needs the person.",
  E4: "Only that browser holds the proof.",
  E5: "Storing the key also approves the connector.",
  E6: "It lets an artifact call an outside service with the owner's key.",
  E7: "The consent page belongs to the provider.",
  E8: "It needs eyes.",
  E10: "They are stored only in that browser.",
};

const lines = (path: string) => readFileSync(path, "utf8").split("\n").filter(line => line && !/^#( |$)/.test(line));
const list = (cell: string) => cell === "-" ? [] : cell.split(", ");

function readTable() {
  let area = "";
  return lines(TABLE).flatMap(line => {
    if (line.startsWith("## ")) { area = line.slice(3); return []; }
    const [who, ability, uses, how, tools, ...rest] = line.split(" | ");
    if (tools === undefined || rest.length) throw new Error(`A line in ${TABLE} needs five columns: ${line}`);
    return [{ area, who, ability, uses: list(uses), how, tools: list(tools) }];
  });
}
type Row = ReturnType<typeof readTable>[number];
const readGaps = () => new Map(lines(GAPS).map(line => line.split(" | ") as [string, string]));
const commandsOf = ({ how }: Row) => /^(?:gap|not an ability|exception .*)$/.test(how) ? [] : how.split(", ");

/** What the code has: routes and live settings, agent tools, and the options of each command that help shows. */
function registered() {
  const served = routes("", new AbortController().signal).routes.filter(({ method }) => method !== "ALL" && method !== "OPTIONS")
    .map(({ method, path }) => `${method} ${path.replace(/:(\w+)(?:\{[^}]*\})?/g, "{$1}")}`);
  const settings = Object.keys(definitions(() => undefined, () => {}, () => "token", () => "restricted"));
  const program = buildProgram();
  const options = (command: typeof program) => command.options.map(option => option.long);
  const commands = new Map([["", options(program)]]);
  (function walk(parent: typeof program, path: string) {
    for (const command of parent.createHelp().visibleCommands(parent)) {
      const name = path + command.name();
      // Commander has no public way to tell a command from a group of commands.
      if ((command as unknown as { _actionHandler: unknown })._actionHandler) commands.set(name, [...options(program), ...options(command)]);
      walk(command, name + " ");
    }
  })(program, "");
  return { uses: [...new Set(served), ...settings.map(key => "setting " + key)], tools: [...mcpTools, ...dataMcpTools, ...siteMcpTools].map(([name]) => name as string), commands };
}
type Registered = ReturnType<typeof registered>;

/** "access links create SLUG --to EMAIL": the words before the first placeholder, and the options. */
function parse(command: string) {
  return { name: /^(?:[a-z][a-z-]*(?: |$))*/.exec(command)![0].trim(), options: command.match(/--[a-z-]+/g) ?? [] };
}
function exists(command: string, { commands }: Registered) {
  const { name, options } = parse(command), known = commands.get(name);
  return !!known && !!(name || options.length) && options.every(option => known.includes(option));
}

const missing = (from: Iterable<string>, among: Iterable<string>) => { const known = new Set(among); return [...new Set(from)].filter(item => !known.has(item)); };
const twice = (items: string[]) => [...new Set(items.filter((item, index) => items.indexOf(item) !== index))];

/** One sentence for each difference between the lists and the code, with what to do. */
function problems(table: Row[], gaps: Map<string, string>, code: Registered) {
  const uses = table.flatMap(row => row.uses), tools = table.flatMap(row => row.tools), covering = table.flatMap(commandsOf);
  const plumbing = table.filter(row => row.how === "not an ability").flatMap(row => row.uses);
  const open = table.filter(row => row.how === "gap").map(row => row.ability);
  const approved = table.filter(row => row.how.startsWith("exception ")).map(row => row.how.slice(10));
  return [
    ...missing([...code.uses, ...code.tools], [...uses, ...tools])
      .map(item => `${item} is not in ${TABLE}: add it to the ability it serves, and name the command that does the same.`),
    ...missing(code.commands.keys(), ["", ...covering.map(command => parse(command).name)])
      .map(name => `The command "${name}" is not in ${TABLE}: name it at the ability it covers.`),
    ...missing([...uses, ...tools], [...code.uses, ...code.tools])
      .map(item => `${item} is in ${TABLE} but not in the code: remove it there.`),
    ...table.flatMap(row => commandsOf(row).filter(command => !exists(command, code))
      .map(command => `"${row.ability}" is covered by "${command}", which does not exist: bring the command back or name the one that replaces it.`)),
    // Whoever does not administer the server cannot get the power `admin`. `workspace list` only shows more with it.
    ...table.filter(row => !/server admin|operator/.test(row.who) && commandsOf(row).length && commandsOf(row).every(command => command !== "workspace list" && ["admin", "download"].includes(powerFor(parse(command).name) ?? "")))
      .map(row => `"${row.ability}" is for a ${row.who}, but each of its commands needs the power of an administrator of the server: let one of them work without it.`),
    ...missing(open, gaps.keys())
      .map(ability => `"${ability}" is a new gap: add a command for it, or, if the server part lands first, a line with the planned command in ${GAPS} and an issue.`),
    ...missing(gaps.keys(), open)
      .map(ability => `"${ability}" is no longer a gap in ${TABLE}: delete its line in ${GAPS}.`),
    ...[...gaps].filter(([, planned]) => !planned.includes("(") && planned.split(", ").every(command => exists(command, code)))
      .map(([ability, planned]) => `"${ability}" is a gap, but "${planned}" exists: write the command in ${TABLE} and delete the line in ${GAPS}.`),
    ...missing(approved, Object.keys(exceptions))
      .map(id => `Exception ${id} is not approved: add a command, or ask the owner for an exception.`),
    ...missing(Object.keys(exceptions), approved)
      .map(id => `Exception ${id} is not used in ${TABLE}: remove it from the test.`),
    ...[
      ...twice(table.map(row => row.ability)), ...table.flatMap(row => [...twice(row.uses), ...twice(row.tools)]), ...twice(approved),
      ...twice(uses.filter(item => item.startsWith("setting ") || plumbing.includes(item))),
    ].map(item => `${item} is listed twice in ${TABLE}: keep one of the two.`),
  ];
}

function page(table: Row[]) {
  const abilities = table.filter(row => row.how !== "not an ability");
  const code = (items: string[], prefix = "") => items.map(item => "`" + prefix + item + "`").join(", ");
  const how = (row: Row) => row.how === "gap" ? "Not yet" : row.how.startsWith("exception ") ? "Only in a browser" : code(commandsOf(row), "reslope ");
  const count = (rows: Row[]) => [rows.filter(row => commandsOf(row).length), rows.filter(row => row.how.startsWith("exception ")), rows.filter(row => row.how === "gap")]
    .map(found => found.length).join(" | ");
  const areas = [...new Set(abilities.map(row => row.area))].map(area => ({ area, rows: abilities.filter(row => row.area === area) }));
  return `# What the command line covers

<!-- Made from ${TABLE} with "bun run generate:cli-coverage". Do not edit. -->

Everything you can do in Reslope, and the command that does it. "Not yet" means that the ability has no command, or that the command lacks a part of it.

| Area | Command | Only in a browser | Not yet |
| --- | ---: | ---: | ---: |
${areas.map(({ area, rows }) => `| ${area} | ${count(rows)} |`).join("\n")}
| **All** | ${count(abilities)} |

${areas.map(({ area, rows }) => `## ${area}

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
${rows.map(row => `| ${row.ability} | ${row.who} | ${how(row)} | ${code(row.tools)} |`).join("\n")}
`).join("\n")}
## Only in a browser

What gives an agent more power needs a person. What only shows or takes away access is a command.

| Ability | Reason |
| --- | --- |
${abilities.filter(row => row.how.startsWith("exception ")).map(row => `| ${row.ability} | ${exceptions[row.how.slice(10)]} |`).join("\n")}
`;
}

it("says for every route, live setting, agent tool and command how the command line covers it", () => {
  expect(problems(readTable(), readGaps(), registered())).toEqual([]);
});

it("keeps addresses used by commands out of Internal addresses", () => {
  const covered = new Set(readTable().filter(row => commandsOf(row).length).flatMap(row => row.uses));
  const conflicts = listedAddresses("Internal addresses").filter(address => covered.has(address.replace(/<(\w+)>/g, "{$1}")));
  expect(conflicts, "Document these command addresses as public in docs/API.md").toEqual([]);
});

it("explains what each live setting does before the command line changes it", () => {
  const settings = Object.keys(definitions(() => undefined, () => {}, () => "token", () => "restricted"));
  expect([...Object.keys(meanings), ...signIn].sort(), "Say what the setting does in cli/src/admin-config.ts.").toEqual(settings.sort());
});

it("keeps the standalone CLI template types aligned with the API", () => {
  const path = "cli/src/template-contract.ts";
  const types = "// Generated by bun run generate:cli-coverage from packages/contracts/src/templates.ts.\n" +
    readFileSync("packages/contracts/src/templates.ts", "utf8");
  if (process.env.UPDATE_CLI_COVERAGE) writeFileSync(path, types);
  expect(readFileSync(path, "utf8")).toBe(types);
});

it("keeps the readable page up to date", () => {
  const text = page(readTable());
  if (process.env.UPDATE_CLI_COVERAGE) writeFileSync(PAGE, text);
  expect(readFileSync(PAGE, "utf8"), `Refresh ${PAGE} with bun run generate:cli-coverage`).toBe(text);
});

it("teaches no command name that help hides", () => {
  const old = buildProgram().commands.filter(command => (command as unknown as { _hidden: boolean })._hidden).map(command => command.name());
  expect(old).toContain("visibility");
  const taught = new RegExp(`(?:\\breslope |\\bCLI \`)(?:${old.join("|")})(?![\\w-]).*`, "g");
  const texts = globSync(["*.md", "docs/**/*.md", "skills/**/*.md", "src/**/*.{md,txt,ts}", "cli/*.md", "cli/src/**/*.{ts,json}", "packages/contracts/src/**/*.{ts,json}", "apps/*/src/**/*.{ts,tsx}"]);
  expect(texts.flatMap(path => {
    const text = readFileSync(path, "utf8");
    // The 0.3.10 release notes quote the former name to explain its replacement.
    const guide = path === "CHANGELOG.md" ? text.replace("They still taught `reslope visibility`", "") : text;
    return [...guide.matchAll(taught)].map(([line]) => `${path}: ${line}`);
  })).toEqual([]);
});

type Lists = { table: Row[]; gaps: Map<string, string>; code: Registered };
const row = ({ table }: Lists, ability: string) => table.find(item => item.ability === ability)!;
it.each<[string, (lists: Lists) => unknown, string]>([
  ["a new route", ({ code }) => code.uses.push("GET /api/v1/new"), "GET /api/v1/new is not in"],
  ["a new setting", ({ code }) => code.uses.push("setting newLimit"), "setting newLimit is not in"],
  ["a new tool", ({ code }) => code.tools.push("reslope_new"), "reslope_new is not in"],
  ["a new command", ({ code }) => code.commands.set("new", []), 'The command "new" is not in'],
  ["a removed route", ({ code }) => code.uses.splice(code.uses.indexOf("GET /healthz"), 1), "GET /healthz is in"],
  ["a removed command", ({ code }) => code.commands.delete("grep"), '"Search inside one artifact" is covered by "grep", which does not exist'],
  ["a removed option", ({ code }) => code.commands.set("access", []), '"Let viewers edit, view only, or inherit" is covered by "access --viewers", which does not exist'],
  ["a new gap", lists => { row(lists, "List folders").how = "gap"; row(lists, "Move an artifact to a folder").how = "folders list, set --folder"; }, '"List folders" is a new gap'],
  ["a closed gap that is still listed", ({ gaps }) => gaps.set("List folders", "folders tree"), '"List folders" is no longer a gap'],
  ["a gap whose planned command exists", ({ gaps }) => gaps.set("Stop all sharing at once", "find --public"), '"Stop all sharing at once" is a gap, but "find --public" exists'],
  ["an exception nobody approved", lists => { row(lists, "Approve a new device or command line").how = "exception E11"; }, "Exception E11 is not approved"],
  ["a route that is an ability and is not", ({ table }) => table.at(-1)!.uses.push("GET /healthz"), "GET /healthz is listed twice"],
])("notices %s", (_, change, message) => {
  const lists = { table: readTable(), gaps: readGaps(), code: registered() };
  change(lists);
  expect(problems(lists.table, lists.gaps, lists.code)).toContainEqual(expect.stringContaining(message));
});
