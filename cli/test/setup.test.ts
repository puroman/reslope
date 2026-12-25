import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import type { FakeServer } from "./fake-server.js";
import { it as base, put } from "./workspace.js";

const start = process.cwd();
let home: string, project: string;
/** Every test has its own home and project folder. */
const it = base.extend<{ place: void }>({ place: [async ({ dir }, use) => {
  [home, project] = ["home", "project"].map(name => { mkdirSync(join(dir, name)); return realpathSync(join(dir, name)); });
  vi.stubEnv("HOME", home);
  process.chdir(project);
  try { await use(); } finally { process.chdir(start); }
}, { auto: true }] });
beforeEach(() => { for (const key of ["RESLOPE_SHARE_TOKEN", "RESLOPE_TENANT"]) vi.stubEnv(key, undefined); });
afterEach(() => process.chdir(start));

const skill = (version: string, url: string, more = "") => `---\nname: reslope\ndescription: "Publish"\nmetadata:\n  skill_version: "${version}"\n  deployment: "${url}"\n---\n# Reslope\n${more}`;
const block = (version: string, url: string) => `<!-- reslope skill_version: ${version} · source: ${url}/for-agents/AGENTS.md -->\n## Reslope (${url})\n\nUse “${version}”.\n<!-- /reslope -->\n`;
const rule = (version: string, url: string) => `---\ndescription: "Publish"\nalwaysApply: false\n---\n<!-- reslope skill_version: ${version} · source: ${url}/for-agents/cursor-rule.mdc -->\n# Reslope\n`;
const zipOf = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
/** The same without compression, and the archive says that every file is empty. */
function lying(files: Record<string, string>) {
  const zip = Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])), { level: 0 }));
  for (let at = zip.indexOf("PK\x01\x02"); at >= 0; at = zip.indexOf("PK\x01\x02", at + 4)) zip.writeUInt32LE(0, at + 24);
  return new Uint8Array(zip);
}
const skillFiles = (version: string, url: string) => ({ "reslope/SKILL.md": skill(version, url), "reslope/references/guide.md": "guide " + version, "reslope/references/import.md": "import" });
function serve({ state, url }: FakeServer, version = "v1") {
  state.agentFiles.set("skill.zip", { type: "application/zip", body: zipOf(skillFiles(version, url)) });
  state.agentFiles.set("AGENTS.md", { type: "text/markdown; charset=utf-8", body: block(version, url) });
  state.agentFiles.set("cursor-rule.mdc", { type: "text/markdown; charset=utf-8", body: rule(version, url) });
}
async function reslope(address: string, ...args: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(["--base", address, ...args], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {} }));
  const json = args.includes("--json"), failed = err.at(-1)?.startsWith("{");
  return { code, out: out.join("\n"), err: err.join("\n"), value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: failed ? JSON.parse(err.at(-1)!).error : undefined };
}
const agent = (server: FakeServer, ...args: string[]) => reslope(server.url, "setup", "agent", ...args, "--json");
const everything = (folder: string) => readdirSync(folder, { recursive: true }).map(String).sort();
const read = (...parts: string[]) => readFileSync(join(...parts), "utf8");

it("shows what would go where, writes nothing, and sends no token", async ({ server }) => {
  serve(server);
  vi.stubEnv("RESLOPE_TOKEN", server.token());
  const { code, value } = await agent(server);
  expect(code).toBe(0);
  expect(value).toMatchObject({ server: server.url, changed: false, dryRun: true, targets: [
    { agent: "claude", scope: "user", path: join(home, ".claude/skills/reslope"), state: "missing", installed: null, offered: { version: "v1", server: server.url } },
    { agent: "codex", scope: "user", path: join(home, ".agents/skills/reslope") },
    { agent: "agents", scope: "project", path: join(project, "AGENTS.md") }, { agent: "cursor", scope: "project", path: join(project, ".cursor/rules/reslope.mdc") },
  ] });
  expect([...everything(home), ...everything(project)]).toEqual([]);
  expect(server.state.requests).toHaveLength(3);
  expect(server.state.requests.every(({ auth }) => auth === null)).toBe(true);
  expect((await agent(server, "--project")).value.targets.map((row: { path: string }) => row.path.startsWith(project))).toEqual([true, true, true, true]);
  expect((await agent(server, "--user")).value.targets).toHaveLength(2);
  expect((await reslope(server.url, "setup", "agent")).out).toMatch(new RegExp(`^claude\\t.*\\tnot there yet; to write: version v1 of ${server.url}\\n[^]*in place of NAME: reslope --base=\\S+ setup agent NAME --write$`));
});

it.for([["claude", "--project", "--dry-run"], ["codex", "--user"], ["agents", "--out", "my files", "--dry-run"]])("the command it suggests writes to the same place: %s %s", async (args, { server }) => {
  serve(server);
  const shown = (await agent(server, ...args)).value.targets[0].path, line = (await reslope(server.url, "setup", "agent", ...args)).out.split("\n").at(-1)!.split(": reslope ")[1];
  const words = [...line.matchAll(/(?:'[^']*'|[^\s'])+/g)].map(([word]) => word.replaceAll("'", ""));
  expect(words[0]).toBe("--base=" + server.url);
  expect(await reslope(server.url, ...words.slice(1), "--json")).toMatchObject({ code: 0, value: { changed: true, targets: [{ path: shown }] } });
});

it("tells what is there from its SKILL.md only, and notes nothing twice", async ({ server, dir }) => {
  serve(server);
  const folder = join(home, ".claude/skills/reslope"), seen = async () => (await agent(server, "claude")).value.targets[0];
  put(folder, "references/import.md", "import");
  expect(await seen()).toMatchObject({ state: "missing", installed: null });
  await agent(server, "claude", "--write");
  const [note] = everything(dir).filter(name => name.endsWith("setup.json")).map(name => join(dir, name)), before = statSync(note).ino;
  await agent(server, "claude", "--write");
  expect(statSync(note).ino).toBe(before);
  rmSync(join(folder, "references/import.md"));
  expect(await seen()).toMatchObject({ state: "outdated", installed: { version: "v1" }, files: [join(folder, "references/import.md")] });
  expect((await reslope(server.url, "setup", "agent", "claude")).out).toContain("not all of it is as the server has it");
});

it("writes the skill, says where it came from, and updates only its own version", async ({ server }) => {
  serve(server);
  const folder = join(home, ".claude/skills/reslope"), text = await reslope(server.url, "setup", "agent", "claude", "--write");
  expect(text).toMatchObject({ code: 0, err: "" });
  expect(text.out).toContain(`Written: ${folder}, version v1`);
  expect(text.out).toContain("came from " + server.url);
  expect(everything(folder)).toEqual(["SKILL.md", "references", "references/guide.md", "references/import.md"]);
  expect(await agent(server, "claude", "--write")).toMatchObject({ code: 0, value: { changed: false, targets: [{ state: "current", files: [] }] } });

  put(folder, "notes.md", "mine");
  serve(server, "v2");
  expect(await agent(server, "claude", "--write", "--dry-run")).toMatchObject({ code: 0, value: { changed: false, dryRun: true, targets: [{ state: "outdated", installed: { version: "v1", server: server.url }, offered: { version: "v2" } }] } });
  expect(read(folder, "references/guide.md")).toBe("guide v1");
  expect(await agent(server, "claude", "--write")).toMatchObject({ code: 0, value: { changed: true } });
  expect([read(folder, "references/guide.md"), read(folder, "notes.md")]).toEqual(["guide v2", "mine"]);

  put(folder, "references/guide.md", "my words");
  for (const version of ["v2", "v3"]) {
    serve(server, version);
    expect(await agent(server, "claude", "--write")).toMatchObject({ code: 2, value: undefined, error: { code: "changed_by_hand", message: expect.stringContaining(join(folder, "references/guide.md")) } });
    expect([read(folder, "references/guide.md"), read(folder, "SKILL.md")]).toEqual(["my words", skill("v2", server.url)]);
  }
  expect(await agent(server, "claude", "--write", "--force")).toMatchObject({ code: 0, value: { changed: true } });
  expect(read(folder, "references/guide.md")).toBe("guide v3");
  expect(everything(home).filter(name => name.endsWith(".part"))).toEqual([]);
});

it("does not replace an older rule that something else wrote, but knows the same one", async ({ server }) => {
  serve(server);
  const file = put(project, ".cursor/rules/reslope.mdc", rule("v0", server.url));
  expect(await agent(server, "cursor", "--write")).toMatchObject({ code: 2, error: { code: "changed_by_hand" } });
  writeFileSync(file, rule("v1", server.url));
  expect(await agent(server, "cursor", "--write")).toMatchObject({ code: 0, value: { changed: false } });
  serve(server, "v2");
  expect(await agent(server, "cursor", "--write")).toMatchObject({ code: 0, value: { changed: true } });
  expect(read(file)).toBe(rule("v2", server.url));
});

it("replaces only its block in AGENTS.md, in any encoding and with any line ends", async ({ server }) => {
  serve(server, "v2");
  const file = join(project, "AGENTS.md"), old = block("v1", "https://old.example"), fresh = block("v2", server.url), crlf = (text: string) => text.replaceAll("\n", "\r\n");
  const latin = Buffer.from([0x23, 0xe9, 0xff, 0x0a]);
  for (const [before, after] of [
    ["", fresh], ["# Mine\n", "# Mine\n" + fresh], ["# Mine", "# Mine\n" + fresh], [crlf("# Mine\n"), crlf("# Mine\n" + fresh)], ["# Mine\r\nlast", crlf("# Mine\nlast\n" + fresh)],
    ["# Mine\n" + old + "\nAfter\n", "# Mine\n" + fresh + "\nAfter\n"], [crlf("# Mine\n" + old + "After"), crlf("# Mine\n" + fresh + "After")], [old.trimEnd(), fresh.trimEnd()],
    [latin, Buffer.concat([latin, Buffer.from(fresh)])],
  ] as [string | Buffer, string | Buffer][]) {
    writeFileSync(file, before);
    expect(await agent(server, "agents", "--write")).toMatchObject({ code: 0, value: { changed: true } });
    expect(readFileSync(file).equals(Buffer.from(after)), JSON.stringify(before)).toBe(true);
    expect(await agent(server, "agents", "--write")).toMatchObject({ code: 0, value: { changed: false, targets: [{ state: "current", installed: { version: "v2", server: server.url } }] } });
  }
});

it("changes nothing in AGENTS.md if the block is not clear, also with --force", async ({ server }) => {
  serve(server);
  const file = join(project, "AGENTS.md"), one = block("v0", server.url), [begin] = one.split("\n"), end = "<!-- /reslope -->";
  for (const text of [begin + "\nmine\n", "mine\n" + end + "\n", one + one, end + "\n" + begin + "\n", one.replace(end, end + " mine"), one.replace("-->\n", "--> mine\n"), Buffer.from("# Mine", "utf16le"), Buffer.from("\ufeff\u6211\u7684", "utf16le")]) {
    writeFileSync(file, text);
    expect(await agent(server, "agents", "--write", "--force"), String(text)).toMatchObject({ code: 2, value: undefined, error: { code: "unclear_block" } });
    expect(readFileSync(file).equals(Buffer.from(text))).toBe(true);
    expect(await agent(server, "agents")).toMatchObject({ code: 0, value: { targets: [{ state: "broken" }] } });
  }
});

it("writes nothing when the answer is not what was asked for", async ({ server }) => {
  const page = { type: "text/html", body: "<html>Sign in</html>" }, good = skillFiles("v1", server.url), zip = (files: Record<string, string>) => ({ type: "application/zip", body: zipOf(files) });
  const wrong: [string, string, { type: string; body: string | Uint8Array }][] = [
    ["claude", "skill.zip", page], ["agents", "AGENTS.md", page], ["cursor", "cursor-rule.mdc", page],
    ["claude", "skill.zip", { type: "text/html", body: zipOf(good) }], ["claude", "skill.zip", { type: "application/zip", body: "no archive" }],
    ["claude", "skill.zip", zip({ ...good, "other/SKILL.md": "x" })], ["claude", "skill.zip", zip({ ...good, "reslope/../../out.md": "x" })], ["claude", "skill.zip", zip({ ...good, "reslope/.hidden": "x" })],
    ["claude", "skill.zip", zip({ ...good, "reslope/big.md": "0".repeat(11_000_000) })], ["claude", "skill.zip", zip({ ...good, "reslope/skill.md": "x" })],
    ["claude", "skill.zip", { type: "application/zip", body: lying({ ...good, "reslope/big.md": "0".repeat(11_000_000) }) }],
    ["claude", "skill.zip", zip({ "reslope/other.md": "x" })], ["claude", "skill.zip", zip({ "reslope/SKILL.md": "<html>" })],
    ["agents", "AGENTS.md", { type: "text/markdown", body: "# Sign in" }], ["agents", "AGENTS.md", { type: "text/markdown", body: "# More\n" + block("v1", server.url) }], ["cursor", "cursor-rule.mdc", { type: "text/markdown", body: "# Sign in" }],
  ];
  for (const [name, source, answer] of wrong) {
    server.state.agentFiles.set(source, answer);
    expect(await agent(server, name, "--write"), JSON.stringify(answer).slice(0, 80)).toMatchObject({ code: 1, value: undefined, error: { code: "unexpected_answer" } });
  }
  server.state.agentFiles.clear();
  expect(await agent(server, "claude", "--write")).toMatchObject({ code: 1, error: { code: "not_supported", message: expect.stringContaining("too old") } });
  expect([...everything(home), ...everything(project)]).toEqual([]);
});

it("follows a link of the person, but none that leads out of the project or the skill folder", async ({ dir, server }) => {
  serve(server);
  const outside = put(dir, "elsewhere/file.md", "theirs"), guide = put(project, "CLAUDE.md", "# Mine\n"), file = join(project, "AGENTS.md");
  symlinkSync("CLAUDE.md", file);
  expect(await agent(server, "agents", "--write")).toMatchObject({ code: 0, value: { targets: [{ path: guide }] } });
  expect(read(guide)).toBe("# Mine\n" + block("v1", server.url));
  for (const target of [outside, "nowhere.md"]) {
    renameSync(file, join(dir, "old" + Math.random()));
    symlinkSync(target, file);
    expect(await agent(server, "agents", "--write")).toMatchObject({ code: 2, value: undefined });
  }
  symlinkSync(dirname(outside), join(project, ".cursor"));
  expect(await agent(server, "cursor", "--write", "--force")).toMatchObject({ code: 2 });
  // Settings that a person keeps in another folder.
  mkdirSync(join(dir, "dotfiles/reslope"), { recursive: true });
  mkdirSync(join(home, ".claude/skills"), { recursive: true });
  symlinkSync(join(dir, "dotfiles/reslope"), join(home, ".claude/skills/reslope"));
  expect(await agent(server, "claude", "--write")).toMatchObject({ code: 0, value: { changed: true } });
  expect(read(dir, "dotfiles/reslope/SKILL.md")).toBe(skill("v1", server.url));
  mkdirSync(join(home, ".agents/skills/reslope"), { recursive: true });
  symlinkSync(dirname(outside), join(home, ".agents/skills/reslope/references"));
  expect(await agent(server, "codex", "--write", "--force")).toMatchObject({ code: 2 });
  expect(everything(join(dir, "elsewhere"))).toEqual(["file.md"]);
  expect(read(outside)).toBe("theirs");
});

it("writes into another folder, and refuses what does not fit together", async ({ dir, server }) => {
  serve(server);
  const out = join(realpathSync(dir), "new/place");
  expect(await agent(server, "codex", "--out", out, "--dry-run")).toMatchObject({ code: 0, value: { dryRun: true } });
  expect(existsSync(out)).toBe(false);
  for (const name of ["codex", "agents", "cursor"]) expect(await agent(server, name, "--out", out)).toMatchObject({ code: 0, value: { changed: true, targets: [{ scope: "out" }] } });
  expect(everything(out).filter(name => /\./.test(name))).toEqual(["AGENTS.md", "reslope.mdc", "reslope/SKILL.md", "reslope/references/guide.md", "reslope/references/import.md"]);
  server.state.requests = [];
  for (const args of [["--write"], ["--out", out], ["agents", "--user"], ["cursor", "--user", "--write"], ["claude", "--user", "--project"], ["claude", "--write", "--out", out], ["windsurf"]])
    expect(await agent(server, ...args), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(server.state.requests).toEqual([]);
  vi.stubEnv("HOME", "");
  expect(await agent(server, "claude", "--write")).toMatchObject({ code: 2, error: { message: expect.stringContaining("no home folder") } });
  expect(await agent(server, "claude", "--write", "--project")).toMatchObject({ code: 0 });
  expect(everything(home)).toEqual([]);
});

it("setup mcp prints the prompt, the address and what each client needs, and no token", async ({ server }) => {
  const token = server.token();
  vi.stubEnv("RESLOPE_TOKEN", token);
  const url = server.url + "/mcp", { code, value } = await reslope(server.url, "setup", "mcp", "--json");
  expect({ code, value }).toMatchObject({ code: 0, value: { server: server.url, url, prompt: expect.stringContaining(`Read ${server.url}/for-agents.md and help me publish and share artifacts with Shelf.`), clients: {
    claude: { command: "claude mcp add --transport http reslope " + url }, codex: { command: `codex mcp add reslope --url ${url}` },
    cursor: { config: { mcpServers: { reslope: { url } } } }, stdio: { config: { mcpServers: { reslope: { command: "reslope", args: ["mcp", "--base=" + server.url] } } } }, chatgpt: { then: expect.stringContaining(url) } } } });
  expect(JSON.parse((await reslope(server.url, "setup", "mcp", "cursor")).out)).toEqual({ mcpServers: { reslope: { url } } });
  expect((await reslope(server.url, "setup", "mcp", "claude")).out).toBe("claude mcp add --transport http reslope " + url);
  expect(Object.keys((await reslope(server.url, "setup", "mcp", "codex", "--json")).value.clients)).toEqual(["codex"]);
  const all = await reslope(server.url.replace("://", "://ann:secret@") + "/shelf", "setup", "mcp");
  expect(all).toMatchObject({ code: 0, err: expect.stringContaining("did not answer as a Reslope server") });
  expect(all.out).toContain(server.url + "/shelf/mcp");
  expect(all.out + all.err).not.toMatch(/secret|ahp_/);
  expect(server.state.requests.every(({ auth }) => !auth?.startsWith("Bearer"))).toBe(true);
  expect(await reslope(server.url, "setup", "mcp", "nobody", "--json")).toMatchObject({ code: 2 });
});
