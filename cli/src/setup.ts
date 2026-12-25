/** `reslope setup`: the instructions of this server as files for an agent, and what connects a client to its agent tools. Never sends or prints a token. */
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { Argument, Option } from "commander";
import { agentPrompt } from "./agent-prompt.js";
import { safeRelativePath } from "./archive.js";
import { quote, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { ReslopeClient } from "./client.js";
import { configDir, save as saveConfig } from "./config.js";
import { jsonText, oneLine, t } from "./i18n.js";
import { unzip } from "./link.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { save } from "./saved-files.js";
import { address } from "./server-file.js";

const SKILL = "reslope";
type Source = "skill.zip" | "AGENTS.md" | "cursor-rule.mdc";
/** The same places as the commands on the website. `home`: it can serve every project of a person, and does so unless asked otherwise. */
const AGENTS: Record<string, { source: Source; folder: string; home?: true }> = {
  claude: { source: "skill.zip", folder: ".claude/skills", home: true }, codex: { source: "skill.zip", folder: ".agents/skills", home: true },
  agents: { source: "AGENTS.md", folder: "" }, cursor: { source: "cursor-rule.mdc", folder: ".cursor/rules" },
};
const names = Object.keys(AGENTS);

const BEGIN = /^<!-- reslope skill_version:.*$/gm, END = /^<!-- \/reslope -->.*$/gm;
/** Where the block of a server stands in a text: undefined without one, null if that is not clear. */
function blockIn(text: string) {
  const begins = [...text.matchAll(BEGIN)], ends = [...text.matchAll(END)], [begin] = begins, [end] = ends;
  if (!begin && !end) return /^(?:\xff\xfe|\xfe\xff)|\0/.test(text) ? null : undefined;
  if (begins.length !== 1 || ends.length !== 1 || end.index < begin.index || !/^<!--(?:(?!-->).)*-->\s*$/.test(begin[0]) || !/^<!-- \/reslope -->\s*$/.test(end[0])) return null;
  return { from: begin.index, to: end.index + end[0].length };
}
// One character for each byte, so that a text in any encoding stays as it is.
const bytewise = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
/** The text with the block replaced, or added at its end. Null if it is not clear where the block belongs. */
function withBlock(old: Uint8Array | undefined, block: Uint8Array) {
  const text = bytewise(old ?? new Uint8Array()), place = blockIn(text), eol = /\r?\n/.exec(text)?.[0] ?? "\n", fresh = bytewise(block).replaceAll("\n", eol);
  if (place === null) return null;
  return Buffer.from(place ? text.slice(0, place.from) + fresh.trimEnd() + text.slice(place.to) : text + (text && !text.endsWith("\n") ? eol : "") + fresh, "latin1");
}

/** Which version of the instructions a file holds, and the server that it names. */
function facts(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString("utf8");
  return { version: /\bskill_version: "?([\w.-]+)/.exec(text)?.[1] ?? null,
    server: /^(?: {2}deployment: "|<!-- reslope skill_version: .*source: )(https?:\/\/[^\s"]+?)(?:\/for-agents\/[\w.-]+)?(?:"| -->)/m.exec(text)?.[1] ?? null };
}

/** The files in an answer of the server, or undefined if it is not what was asked for. */
function filesIn(source: Source, bytes: Uint8Array): Map<string, Uint8Array> | undefined {
  const text = Buffer.from(bytes).toString("utf8"), latin = bytewise(bytes);
  if (source === "AGENTS.md") return blockIn(latin)?.from === 0 && blockIn(latin)!.to === latin.trimEnd().length ? new Map([["AGENTS.md", bytes]]) : undefined;
  if (source === "cursor-rule.mdc") return /^---\n[^]*?\n---\n<!-- reslope skill_version: /.test(text) ? new Map([["reslope.mdc", bytes]]) : undefined;
  try {
    // A real one has a few short texts.
    const files = unzip(bytes, 10_000_000), main = SKILL + "/SKILL.md", skill = files.get(main);
    if (!skill || new Set([...files.keys()].map(name => name.toLowerCase())).size !== files.size || ![...files.keys()].every(name => name.startsWith(SKILL + "/") && safeRelativePath(name) === name) || !/^---\nname: reslope\n[^]*?\n---\n/.test(Buffer.from(skill).toString("utf8"))) return;
    // It names the version, so it goes last: then an interrupted update still looks like the old one.
    files.delete(main);
    return files.set(main, skill);
  } catch { return; }
}
async function offered(c: ReslopeClient, source: Source) {
  const { bytes, type } = await c.agentFile(source).catch((error: unknown) => {
    if (answer(error)?.status !== 404) throw error;
    throw new CliError(t("{base} has no {source} for agents: it is too old, or not a Reslope server. Nothing was written.", { base: address(c.baseUrl), source }), EXIT.failed, { cause: error, code: "not_supported", denied: false });
  });
  const files = type === (source === "skill.zip" ? "application/zip" : "text/markdown") ? filesIn(source, bytes) : undefined;
  if (!files) throw new CliError(t("{base} answered with something else than its {source}, perhaps the page of a proxy. Nothing was written.", { base: address(c.baseUrl), source }), EXIT.failed, { code: "unexpected_answer" });
  return { files, ...facts([...files.values()].at(-1)!) };
}

/** The path without links, also when the end of it is not there yet. */
async function real(file: string): Promise<string> {
  try { return await realpath(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (await lstat(file).catch(() => undefined)) usage(t("{file} is a link that leads nowhere, so nothing was written.", { file }));
    return path.join(await real(path.dirname(file)), path.basename(file));
  }
}
const inside = (root: string, file: string) => !/^\.\.(?:[\\/]|$)/.test(path.relative(root, file)) && !path.isAbsolute(path.relative(root, file));
async function fileAt(file: string) {
  const found = await stat(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  if (found && !found.isFile()) usage(t("{file} is not a file, so nothing was written.", { file }));
  return found ? await readFile(file) : undefined;
}

const recordFile = () => path.join(configDir(), "setup.json"), digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** The digest of each file that this command wrote. It tells an older version from one that somebody has changed. */
async function records(): Promise<Record<string, string>> {
  try { return Object.assign(Object.create(null), JSON.parse(await readFile(recordFile(), "utf8")).files); } catch { return Object.create(null); }
}

type Scope = "user" | "project" | "out";
/** Compares what is in one place with what the server gives. Changes nothing. */
async function plan(agent: string, scope: Scope, top: string, offer: Awaited<ReturnType<typeof offered>>) {
  const { source, folder } = AGENTS[agent], known = await records(), root = await real(top), writes = new Map<string, Uint8Array>(), edited: string[] = [], digests: Record<string, string> = {};
  // The last file is the one that names the version.
  let place = path.join(top, scope === "out" ? "" : folder), there: Uint8Array | undefined;
  // The skill folder may be a link, but nothing in it.
  if (source === "skill.zip") place = await real(path.join(place, SKILL));
  for (const [name, bytes] of offer.files) {
    const asked = path.join(place, source === "skill.zip" ? name.slice(SKILL.length + 1) : name), file = await real(asked);
    // A project can come from somebody else, and its links could lead to any file.
    if (scope !== "user" && !inside(root, file) || source === "skill.zip" && file !== asked) usage(t("{file} is or goes through a link that leads out of its folder, so nothing was written.", { file: asked }));
    const old = await fileAt(file), next = source === "AGENTS.md" ? withBlock(old, bytes) : bytes;
    if (source !== "skill.zip") place = file;
    there = old;
    if (!next) return { agent, scope, path: place, state: "broken" as const, installed: null, writes, edited, digests };
    digests[file] = digest(next);
    if (old && digest(old) === digests[file]) continue;
    writes.set(file, next);
    if (old && source !== "AGENTS.md" && known[file] !== digest(old)) edited.push(file);
  }
  const block = there && source === "AGENTS.md" ? blockIn(bytewise(there)) : undefined;
  if (source === "AGENTS.md") there = block ? there!.subarray(block.from, block.to) : undefined;
  const state = !writes.size ? "current" as const : edited.length ? "edited" as const : there ? "outdated" as const : "missing" as const;
  return { agent, scope, path: place, state, installed: there ? facts(there) : null, writes, edited, digests };
}
type Plan = Awaited<ReturnType<typeof plan>>;

const from = ({ version, server }: ReturnType<typeof facts>) => t("version {version} of {server}", { version: version ?? "?", server: server ?? "?" });
const states = {
  missing: "not there yet; to write: {offered}", current: "up to date: {installed}", outdated: "{installed} is there; to write: {offered}",
  incomplete: "{installed} is there, but not all of it is as the server has it",
  edited: "changed by hand, or not written by this command: {installed}; to write: {offered}. Only --force replaces it",
  broken: "there is not exactly one block from <!-- reslope skill_version: to <!-- /reslope -->, or it is not plain text. Put that right by hand first",
};
function stateText({ state, installed }: Plan, offered: ReturnType<typeof facts>) {
  const same = installed && from(installed) === from(offered);
  return t(states[state === "outdated" && same ? "incomplete" : state], { installed: installed ? from(installed) : t("files without SKILL.md"), offered: from(offered) });
}

function home() {
  const folder = process.env.HOME ?? homedir();
  return path.isAbsolute(folder) ? folder : usage("There is no home folder. Use --project, or choose a folder with --out");
}

function agentFiles(session: Session) {
  const { base, make, emit, io, err, next } = session, say = (line: string) => io.out(oneLine(line));
  return async (agent: string | undefined, { user, project, write, out, dryRun, force }: { user?: true; project?: true; write?: true; out?: string; dryRun?: true; force?: true }) => {
    const writing = !dryRun && (write || out !== undefined);
    if (!agent && (write || out !== undefined)) usage(t("Say for which agent: {names}", { names: names.join(", ") }));
    if (agent && user && !AGENTS[agent].home) usage("AGENTS.md and the Cursor rule belong to a project: leave out --user, or choose a folder with --out");
    const c = make(base(), null), chosen = agent ? [agent] : names.filter(name => !user || AGENTS[name].home), offers = new Map<Source, Awaited<ReturnType<typeof offered>>>(), plans: Plan[] = [];
    for (const name of chosen) {
      const { source, home: personal } = AGENTS[name], scope: Scope = out !== undefined ? "out" : user || personal && !project ? "user" : "project";
      if (!offers.has(source)) offers.set(source, await offered(c, source));
      plans.push(await plan(name, scope, scope === "user" ? home() : path.resolve(process.cwd(), out ?? "."), offers.get(source)!));
    }
    const versionOf = ({ agent }: Plan) => offers.get(AGENTS[agent].source)!, [first] = plans;
    if (writing) {
      if (first.state === "broken" || first.state === "edited" && !force) throw new CliError(t("{path}: {state}. Nothing was changed.", { path: first.edited.join(", ") || first.path, state: stateText(first, versionOf(first)) }),
        EXIT.usage, { code: first.state === "broken" ? "unclear_block" : "changed_by_hand", next: null });
      for (const [file, bytes] of first.writes) {
        await mkdir(path.dirname(file), { recursive: true });
        await save(file, bytes);
      }
      const known = await records();
      if (AGENTS[first.agent].source !== "AGENTS.md" && Object.entries(first.digests).some(([file, value]) => known[file] !== value)) {
        try { saveConfig(recordFile(), JSON.stringify({ files: { ...known, ...first.digests } }, null, 2) + "\n"); }
        catch { err("What was written could not be noted here, so the next update will need --force."); }
      }
    }
    const server = address(c.baseUrl), changed = writing && first.writes.size > 0;
    emit({ server, changed, ...!writing && { dryRun: true }, targets: plans.map(row => {
      const { version, server } = versionOf(row);
      return { agent: row.agent, scope: row.scope, path: row.path, state: row.state, installed: row.installed, offered: { version, server }, files: [...row.writes.keys()], edited: row.edited };
    }) }, () => {
      if (changed) {
        const { version } = versionOf(first);
        say(t("Written: {path}, version {version}", { path: first.path, version: version ?? "?" }) + (first.installed ? t(" (before: {installed})", { installed: from(first.installed) }) : ""));
        say(t("It holds instructions that agents follow, and it came from {server}. Read it if you do not know that server.", { server }));
        return;
      }
      for (const row of plans) io.out([row.agent, row.path, stateText(row, versionOf(row))].map(oneLine).join("\t"));
      // With the same server and place as this call.
      const place = [...user ? ["--user"] : [], ...project ? ["--project"] : [], out === undefined ? "--write" : "--out=" + quote(out)];
      if (!writing) say(t(agent ? "Nothing was written. To write it: {command}" : "Nothing was written. To write one of them, with its name in place of NAME: {command}", { command: next(["setup agent", agent ?? "NAME", ...place].join(" ")) }));
    });
  };
}

/** What each client needs: a command, a configuration, or steps in its window. `then` is what a person does next. */
const connections = (url: string, base: string): Record<string, { command?: string; config?: object; then: string }> => ({
  claude: { command: "claude mcp add --transport http reslope " + quote(url), then: t("Then run /mcp in Claude Code to sign in.") },
  codex: { command: "codex mcp add reslope --url " + quote(url), then: t("Then sign in: codex mcp login reslope") },
  cursor: { config: { mcpServers: { reslope: { url } } }, then: t("Put it into ~/.cursor/mcp.json, or the file with mcpServers of another client. The client opens the browser to sign in.") },
  chatgpt: { then: t("Add the address {url} as a connector, with OAuth and Dynamic Client Registration.", { url }) },
  stdio: { config: { mcpServers: { reslope: { command: "reslope", args: ["mcp", "--base=" + base] } } }, then: t("For a client that only runs local commands. It uses the sign-in of reslope login.") },
});

export function settingUp(session: Session) {
  const { program, base, make, emit, io, err } = session, setup = program.command("setup").description(t("Give an agent the instructions of this server as files, or connect a client to its agent tools"));
  setup.command("agent").description(t("Show what this server has for an agent, where it goes and what is there already; with --write, write it"))
    .addArgument(new Argument("[agent]", t("claude or codex for the skill, agents for the block in AGENTS.md, cursor for its rule (default: show all)")).choices(names))
    .option("--user", t("in your home folder, for every project (the default for claude and codex)"))
    .addOption(new Option("--project", t("in the current folder (the default for agents and cursor)")).conflicts("user"))
    .option("--write", t("write the files; without this or --out, nothing is written"))
    .addOption(new Option("--out <dir>", t("write them into this folder instead")).conflicts(["user", "project", "write"]))
    .option("--dry-run", t("show what --write or --out would do, and write nothing"))
    .option("--force", t("also replace a skill or rule that was changed by hand"))
    .addHelpText("after", t("In AGENTS.md only the block of Reslope is replaced, and the rest stays. It never asks: a file that was changed by hand stops it with exit code 2. No token is sent. The files are instructions that agents follow, so write only those of a server you trust."))
    .action(agentFiles(session));
  reads(setup.command("mcp")).description(t("Print what connects a client to the agent tools of this server. It changes no configuration and prints no token"))
    .addArgument(new Argument("[client]", t("claude (Claude Code), codex, cursor (or another client with a JSON file), chatgpt, or stdio for a local command (default: all)")).choices(Object.keys(connections("", ""))))
    .action(async (client?: string) => {
      const c = make(base(), null), server = address(c.baseUrl), url = server + "/mcp", all = connections(url, server);
      const { displayName } = await c.instance().catch(() => { err(t("{base} did not answer as a Reslope server. Check the address before you use this.", { base: server })); return { displayName: undefined }; });
      const prompt = agentPrompt(server, t, typeof displayName === "string" && displayName ? oneLine(displayName) : "Reslope"), clients = client ? { [client]: all[client] } : all;
      const lines = ({ command, config, then }: typeof all[string]) => [...command ? [command] : [], ...config ? [jsonText(config, 2)] : [], then];
      emit({ server, url, prompt, clients }, () => {
        // For one client, standard output holds only what to paste.
        if (client) { const all = lines(clients[client]), then = all.length > 1 ? all.pop()! : undefined; all.forEach(io.out); if (then) err(then); return; }
        [t("Give your agent this prompt:"), prompt, "", t("Or add the server address: {url}", { url }), ...Object.entries(all).flatMap(([name, how]) => ["", name + ":", ...lines(how)])].forEach(io.out);
      });
    });
}
