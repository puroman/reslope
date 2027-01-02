import { administrator } from "./administrator.js";
import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { changes } from "../src/arguments.js";
import { buildProgram, run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { signedIn, useAccount } from "../src/accounts.js";
import { writeStoredConfig, writeToken } from "../src/config.js";
import { LINK_FILE } from "../src/link.js";
import { siteOperations } from "../src/sites.js";
import { it, put } from "./workspace.js";
import { startFakeServer, type FakeServer } from "./fake-server.js";

const html = "<html><body>Tide</body></html>";
const badToken = "ahp_not_known_here";

function terminal(options: { fetch?: typeof fetch; stdin?: string } = {}) {
  return async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => options.stdin ?? html, openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: options.fetch, sleep: async () => {} }));
    return { code, out, err };
  };
}
/** Checks the rule for --json: one value or nothing on standard output, and a failure as one line of JSON on standard error. */
async function strict(cli: ReturnType<typeof terminal>, ...args: string[]) {
  const { code, out, err } = await cli(...args, "--json");
  const value = out.length ? JSON.parse(out.join("\n")) : undefined;
  const errors = err.filter(line => line.startsWith("{")).map(line => JSON.parse(line));
  if (code === 0) expect(errors).toEqual([]);
  else {
    expect(err, args.join(" ")).toHaveLength(1);
    expect(errors, err.join("\n")).toEqual([{ error: { code: expect.any(String), message: expect.stringMatching(/./), ...errors[0]?.error.next && { next: expect.stringMatching(/^reslope /) } } }]);
  }
  return { code, value, err, error: errors[0]?.error as { code: string; message: string; next?: string } | undefined };
}
function signIn(server: FakeServer, token = server.token()) {
  writeStoredConfig({ baseUrl: server.url });
  writeToken(server.url, token);
}
/** Signs in as a listed connection, which becomes the current one. Returns its name. */
const connect = (server: FakeServer, email = "ann@example.com") => signedIn(server.url, server.token(), { email });
const latest = (server: FakeServer, slug: string) => server.state.sites.get(slug)!.versions.at(-1)!;
const owner = (server: FakeServer) => new ReslopeClient({ baseUrl: server.url, token: server.token(), sleep: async () => {} });

/**
 * Every visible command. SLUG is an artifact, FILE a page and FOLDER a folder linked to the artifact.
 * APP is the address of an app that asks for access.
 * `refused` is the exit code with a token that the server does not know, `missing` with an artifact that does not exist.
 * A text instead of a code says why the case cannot happen.
 */
const none = "names no artifact", local = "does not use the token", operator = "needs the operator token, see admin-artifacts.test.ts", shared = "needs the power artifacts, see admin-access.test.ts";
const commands: Record<string, { args?: string[]; refused: number | string; missing: number | string }> = {
  "login": { refused: local, missing: none },
  "logout": { refused: local, missing: none },
  "claim": { refused: 3, missing: "needs a proof on this computer first, see anonymous.test.ts" },
  "whoami": { refused: 3, missing: none },
  "accounts list": { refused: local, missing: none },
  "accounts use": { args: ["name"], refused: local, missing: none },
  "accounts remove": { args: ["name"], refused: local, missing: none },
  "publish": { args: ["FILE", "--tag", "type:report", "--folder", "fld_1"], refused: 3, missing: none },
  "access": { args: ["SLUG"], refused: 3, missing: 1 },
  "access set": { args: ["SLUG", "--audience", "login", "--yes"], refused: 3, missing: "says so in its own words, see access-several.test.ts" },
  "access show": { args: ["SLUG"], refused: 3, missing: "says so in its own words, see access-several.test.ts" },
  "access passcode": { args: ["SLUG", "--show-passcode"], refused: 3, missing: "says so in its own words, see main-link.test.ts" },
  "access follow": { args: ["SLUG", "--yes"], refused: 3, missing: "says so in its own words, see main-link.test.ts" },
  "access stop": { args: ["SLUG", "--yes"], refused: 3, missing: "says so in its own words, see main-link.test.ts" },
  "access explain": { args: ["SLUG"], refused: 3, missing: "says so in its own words, see main-link.test.ts" },
  "access people": { args: ["SLUG"], refused: 3, missing: "says so in its own words, see people-roles.test.ts" },
  "access grant": { args: ["SLUG", "--to", "bo@example.com", "--role", "viewer", "--yes"], refused: 3, missing: "says so in its own words, see people-roles.test.ts" },
  "access revoke": { args: ["SLUG", "--from", "bo@example.com", "--yes"], refused: 3, missing: "says so in its own words, see people-roles.test.ts" },
  "access roles": { args: ["SLUG"], refused: 3, missing: "says so in its own words, see people-roles.test.ts" },
  "access managed": { refused: 3, missing: none },
  "people search": { args: ["Ann"], refused: 3, missing: none },
  "audit": { args: ["SLUG"], refused: 3, missing: 1 },
  "access app invite": { args: ["SLUG", "friend@example.com"], refused: 3, missing: 1 },
  "access app list": { args: ["SLUG"], refused: 3, missing: 1 },
  "access app revoke": { args: ["SLUG", "invite_1"], refused: 3, missing: 1 },
  "access app join": { args: ["INVITATION"], refused: 3, missing: none },
  "access app leave": { args: ["SLUG"], refused: 3, missing: 1 },
  "access links create": { args: ["SLUG"], refused: 3, missing: 1 },
  "access links list": { args: ["SLUG"], refused: 3, missing: 1 },
  "access links update": { args: ["SLUG", "share_1", "--label", "Board"], refused: 3, missing: 1 },
  "access links revoke": { args: ["SLUG", "share_1"], refused: 3, missing: 1 },
  "update": { args: ["SLUG", "FILE", "--expected-version", "ver_1"], refused: 3, missing: 1 },
  "push": { args: ["FOLDER"], refused: 3, missing: 1 },
  "pull": { args: ["SLUG", "NEW"], refused: 3, missing: 1 },
  "status": { args: ["FOLDER"], refused: 3, missing: 1 },
  "versions list": { args: ["SLUG"], refused: 3, missing: 1 },
  "versions diff": { args: ["SLUG"], refused: 3, missing: 1 },
  "versions wait": { args: ["SLUG", "--timeout", "1"], refused: 3, missing: 1 },
  "open": { args: ["SLUG", "--print"], refused: 3, missing: 1 },
  "versions restore": { args: ["SLUG", "ver_1"], refused: 3, missing: 1 },
  "versions official": { args: ["SLUG", "ver_1"], refused: 3, missing: 1 },
  "lifecycle set": { args: ["SLUG", "retired"], refused: 3, missing: 1 },
  "edit": { args: ["SLUG", "index.html", "--old", "Tide", "--new", "Wind", "--expected-version", "ver_1"], refused: 3, missing: 1 },
  "fork": { args: ["SLUG"], refused: 3, missing: 1 },
  "transfer": { args: ["SLUG", "--to", "bo@example.com", "--yes"], refused: 3, missing: 1 },
  "info": { args: ["SLUG"], refused: 3, missing: 1 },
  "find": { refused: 3, missing: none },
  "tags": { args: ["SLUG", "type:report"], refused: 3, missing: 1 },
  "set": { args: ["SLUG", "--title", "Wind", "--description", "Weekly"], refused: 3, missing: 1 },
  "preview": { args: ["SLUG"], refused: 3, missing: 1 },
  "folders list": { refused: 3, missing: none },
  "folders create": { args: ["Atlases"], refused: 3, missing: none },
  "folders rename": { args: ["fld_1", "Atlases"], refused: 3, missing: none },
  "folders tags": { args: ["fld_1", "maps"], refused: 3, missing: none },
  "folders delete": { args: ["fld_1", "--yes"], refused: 3, missing: none },
  "folders sharing": { args: ["all"], refused: 3, missing: none },
  "folders share": { args: ["all", "--audience", "login", "--yes"], refused: 3, missing: none },
  "folders unshare": { args: ["all", "--yes"], refused: 3, missing: none },
  "defaults show": { refused: 3, missing: none },
  "defaults set": { args: ["--audience", "login", "--yes"], refused: 3, missing: none },
  "defaults clear": { args: ["--yes"], refused: 3, missing: none },
  "folders export": { refused: 3, missing: none },
  "folders import": { args: ["FILING"], refused: 3, missing: none },
  "templates search": { args: ["roadmap"], refused: 3, missing: none },
  "templates show": { args: ["tpl_1"], refused: 3, missing: 1 },
  "templates source": { args: ["SLUG"], refused: 3, missing: 1 },
  "templates use": { args: ["tpl_1"], refused: 3, missing: 1 },
  "templates save": { args: ["SLUG", "--title", "Tide", "--version-id", "ver_1", "--confirm-files"], refused: 3, missing: 1 },
  "templates update": { args: ["tpl_1", "--title", "Tide"], refused: 3, missing: 1 },
  "templates delete": { args: ["tpl_1", "--yes"], refused: 3, missing: 1 },
  "pins list": { refused: 3, missing: none },
  "pins add": { args: ["SLUG"], refused: 3, missing: "says so in its own words, see folders.test.ts" },
  "pins remove": { args: ["SLUG"], refused: 3, missing: "was not pinned then, which is no failure" },
  "grep": { args: ["Tide", "SLUG"], refused: 3, missing: 1 },
  "outline": { args: ["SLUG"], refused: 3, missing: 1 },
  "read": { args: ["SLUG"], refused: 3, missing: 1 },
  "preview-url": { args: ["SLUG"], refused: 3, missing: 1 },
  "uploads list": { refused: 3, missing: none },
  "uploads status": { args: ["ver_1"], refused: 3, missing: none },
  "uploads retry": { args: ["ver_1"], refused: 3, missing: none },
  "uploads cancel": { args: ["ver_1", "--yes"], refused: 3, missing: none },
  "uploads operation": { args: ["quarterly-1"], refused: 3, missing: none },
  "uploads handoff": { args: ["report.zip"], refused: 3, missing: none },
  "uploads publish": { args: ["ver_1"], refused: 3, missing: none },
  "comments list": { args: ["SLUG"], refused: 3, missing: 1 },
  "comments summary": { args: ["SLUG"], refused: 3, missing: 1 },
  "comments unread": { args: ["SLUG"], refused: 3, missing: 1 },
  "comments mark-read": { args: ["SLUG"], refused: 3, missing: 1 },
  "comments follow": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments unfollow": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments handoff": { args: ["SLUG"], refused: 3, missing: 1 },
  "shortcuts prepare": { args: ["SLUG"], refused: 3, missing: 1 },
  "shortcuts resolve": { args: ["site_1", "account_1"], refused: 3, missing: none },
  "like": { args: ["SLUG"], refused: 3, missing: 1 },
  "unlike": { args: ["SLUG"], refused: 3, missing: 1 },
  "likes": { args: ["SLUG"], refused: 3, missing: 1 },
  "activity": { args: ["SLUG"], refused: 3, missing: 1 },
  "comments read": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments context": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments add": { args: ["SLUG", "Blue"], refused: 3, missing: 1 },
  "comments image": { args: ["SLUG", "thread", "--out", "NEW"], refused: 3, missing: 1 },
  "comments result": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments reply": { args: ["SLUG", "thread", "Blue"], refused: 3, missing: 1 },
  "comments edit": { args: ["SLUG", "thread", "message", "Blue"], refused: 3, missing: 1 },
  "comments delete": { args: ["SLUG", "thread", "message", "--yes"], refused: 3, missing: 1 },
  "comments resolve": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments reopen": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments react": { args: ["SLUG", "thread", "message", "👍"], refused: 3, missing: 1 },
  "comments policy": { args: ["SLUG", "off"], refused: 3, missing: 1 },
  "views": { args: ["SLUG"], refused: 3, missing: 1 },
  "export": { args: ["SLUG"], refused: 3, missing: 1 },
  "connectors status": { args: ["SLUG"], refused: 3, missing: 1 },
  "connectors show": { args: ["SLUG"], refused: 3, missing: 1 },
  "connectors run": { args: ["SLUG", "metrics"], refused: 3, missing: 1 },
  "connectors set-key": { args: ["SLUG", "metrics", "--key-file", "FILE", "--yes"], refused: 3, missing: "needs extra powers, see connector-setup.test.ts" },
  "connectors approve": { args: ["SLUG", "metrics", "--yes"], refused: 3, missing: "needs extra powers, see connector-setup.test.ts" },
  "connectors connect": { args: ["SLUG", "metrics"], refused: 3, missing: "needs extra powers, see connector-setup.test.ts" },
  "connectors disconnect": { args: ["SLUG", "metrics", "--yes"], refused: 3, missing: "needs extra powers, see sign-ins.test.ts" },
  "tokens list": { refused: 3, missing: none },
  "tokens approve": { args: ["ABCD-EFGH", "--yes"], refused: 3, missing: none },
  "tokens revoke": { args: ["token_1", "--yes"], refused: 3, missing: none },
  "tokens create": { args: ["Backup", "--out", "NEW"], refused: 3, missing: none },
  "apps list": { refused: 3, missing: none },
  "apps approve": { args: ["APP", "--yes"], refused: 3, missing: none },
  "apps disconnect": { args: ["app_1", "--yes"], refused: 3, missing: none },
  "notifications list": { refused: 3, missing: none },
  "notifications show": { args: ["ntf_1"], refused: 3, missing: none },
  "notifications mark-read": { args: ["--all"], refused: 3, missing: none },
  "actions ls": { args: ["SLUG"], refused: 3, missing: 1 },
  "actions run": { args: ["SLUG", "getProgress"], refused: 3, missing: 1 },
  "data ls": { args: ["SLUG"], refused: 3, missing: 1 },
  "data get": { args: ["SLUG", "docs/one"], refused: 3, missing: 1 },
  "data query": { args: ["SLUG", "docs"], refused: 3, missing: 1 },
  "data set": { args: ["SLUG", "docs/one", "{}"], refused: 3, missing: 1 },
  "data update": { args: ["SLUG", "docs/one", "{}"], refused: 3, missing: 1 },
  "data delete": { args: ["SLUG", "docs/one", "--yes"], refused: 3, missing: 1 },
  "data batch": { args: ["SLUG", "BATCH", "--yes"], refused: 3, missing: 1 },
  "data acquire": { args: ["SLUG", "docs/one"], refused: 3, missing: 1 },
  "data profiles": { args: ["SLUG"], refused: 3, missing: 1 },
  "data runtime": { args: ["SLUG", "roles"], refused: 3, missing: 1 },
  "data personal": { args: ["SLUG", "--delete-all", "--yes"], refused: 3, missing: 1 },
  "data import": { args: ["SLUG", "docs", "ROWS", "--id-field", "id"], refused: 3, missing: 1 },
  "data export": { args: ["SLUG"], refused: 3, missing: 1 },
  "data snapshots": { args: ["SLUG"], refused: 3, missing: 1 },
  "data restore": { args: ["SLUG", "1", "--if-generation", "2"], refused: 3, missing: 1 },
  "delete": { args: ["SLUG"], refused: 3, missing: 1 },
  "admin status": { refused: 3, missing: none },
  "admin log": { refused: 3, missing: none },
  "admin users list": { refused: 3, missing: none },
  "admin users disable": { args: ["ann@example.com", "--reason", "Left", "--yes"], refused: 3, missing: none },
  "admin users enable": { args: ["ann@example.com"], refused: 3, missing: none },
  "admin users set-workspace": { args: ["ann@example.com", "init"], refused: 3, missing: none },
  "admin artifacts list": { refused: 3, missing: none },
  "admin artifacts export": { args: ["SLUG", "--reason", "Client data", "--out", "NEW"], refused: 3, missing: "needs the power artifacts, see admin-export.test.ts" },
  "admin artifacts versions": { args: ["SLUG", "--reason", "Client data"], refused: 3, missing: "needs the power artifacts, see admin-export.test.ts" },
  "admin artifacts access show": { args: ["SLUG", "--reason", "Client data"], refused: 3, missing: shared },
  "admin artifacts access set": { args: ["SLUG", "--reason", "Client data", "--audience", "login", "--yes"], refused: 3, missing: shared },
  "admin artifacts access passcode": { args: ["SLUG", "--reason", "Client data", "--show-passcode"], refused: 3, missing: shared },
  "admin artifacts access follow": { args: ["SLUG", "--reason", "Client data", "--yes"], refused: 3, missing: shared },
  "admin artifacts access stop": { args: ["SLUG", "--reason", "Client data", "--yes"], refused: 3, missing: shared },
  "admin artifacts access grant": { args: ["SLUG", "--reason", "Client data", "--to", "everyone", "--role", "viewer", "--yes"], refused: 3, missing: shared },
  "admin artifacts access revoke": { args: ["SLUG", "--reason", "Client data", "--from", "everyone", "--yes"], refused: 3, missing: shared },
  "admin artifacts access links list": { args: ["SLUG", "--reason", "Client data"], refused: 3, missing: shared },
  "admin artifacts access links create": { args: ["SLUG", "--reason", "Client data", "--policy", "public"], refused: 3, missing: shared },
  "admin artifacts access links update": { args: ["SLUG", "share_1", "--reason", "Client data", "--label", "x"], refused: 3, missing: shared },
  "admin artifacts access links revoke": { args: ["SLUG", "share_1", "--reason", "Client data"], refused: 3, missing: shared },
  "admin artifacts take-down": { args: ["SLUG", "--reason", "Client data", "--yes"], refused: 3, missing: operator },
  "admin artifacts restore": { args: ["SLUG"], refused: 3, missing: operator },
  "admin artifacts delete": { args: ["SLUG", "--reason", "Client data", "--yes"], refused: 3, missing: operator },
  "admin artifacts undelete": { args: ["SLUG"], refused: 3, missing: operator },
  "admin artifacts set-owner": { args: ["SLUG", "ann@example.com", "--yes"], refused: 3, missing: operator },
  "admin config get": { refused: 3, missing: none },
  "admin config set": { args: ["createPolicy=login", "--yes"], refused: 3, missing: none },
  "admin config unset": { args: ["createPolicy", "--yes"], refused: 3, missing: none },
  "admin tag-groups list": { refused: 3, missing: none },
  "admin tag-groups add": { args: ["client"], refused: 3, missing: none },
  "admin tag-groups remove": { args: ["type", "--yes"], refused: 3, missing: none },
  "admin preview-key status": { refused: 3, missing: none },
  "admin preview-key rotate": { args: ["--yes"], refused: 3, missing: none },
  "admin export": { refused: 3, missing: none },
  "admin diff": { args: ["CONFIG"], refused: 3, missing: none },
  "admin apply": { args: ["CONFIG", "--yes"], refused: 3, missing: none },
  "admin maintenance run": { args: ["backfill-text"], refused: 3, missing: none },
  "workspace list": { refused: 3, missing: none },
  "workspace show": { args: ["init"], refused: 3, missing: none },
  "workspace artifacts": { args: ["init"], refused: 3, missing: none },
  "workspace create": { args: ["design", "Design", "--admin", "ann@example.com"], refused: 3, missing: none },
  "workspace rename": { args: ["init", "Design"], refused: 3, missing: none },
  "workspace disable": { args: ["init", "--yes"], refused: 3, missing: none },
  "workspace enable": { args: ["init"], refused: 3, missing: none },
  "workspace members list": { args: ["init"], refused: 3, missing: none },
  "workspace members add": { args: ["init", "ann@example.com"], refused: 3, missing: none },
  "workspace members set": { args: ["init", "ann@example.com", "--role", "admin"], refused: 3, missing: none },
  "workspace members remove": { args: ["init", "ann@example.com", "--yes"], refused: 3, missing: none },
  "workspace defaults show": { args: ["init"], refused: 3, missing: none },
  "workspace defaults set": { args: ["init", "--comments", "off"], refused: 3, missing: none },
  "server info": { refused: local, missing: none },
  "setup agent": { refused: local, missing: none },
  "setup mcp": { refused: local, missing: none },
  "mcp": { refused: "keeps running and answers each call with the reason", missing: none },
  "skill": { refused: 0, missing: none },
  ...Object.fromEntries(siteOperations.map(({ cli, address, required, properties, person, file, folder }) => {
    const samples: Record<string, string> = { slug: "SLUG", artifact: "SLUG", scopes: "sites:write", version: "ver_1", hostname: "blog.example.com", domain: "example.com", reason: "Found again" };
    const options = required.filter(name => !address.includes(name) && name !== file && name !== folder).flatMap(name => {
      const flag = name === "version" ? "--version-id" : "--" + name.replaceAll("_", "-");
      const { type, items } = properties[name], json = type === "object" ? "{}" : items?.properties ? "[]" : undefined;
      return type === "boolean" ? [flag] : [flag, samples[name] ?? json ?? "one"];
    });
    return [cli, { args: [...address.map(name => samples[name] ?? "one"), ...folder ? ["FOLDER"] : file ? [properties[file].type === "string" ? "FILE" : "ROWS"] : [], ...options], refused: person === "open" ? local : 3, missing: address.includes("slug") ? 1 : none }];
  })),
};

function visible() {
  const names: string[] = [], help = buildProgram().createHelp();
  (function visit(command: ReturnType<typeof buildProgram>, path: string[]) {
    const children = help.visibleCommands(command).filter(child => child.name() !== "help");
    // A group runs nothing itself, unless it takes arguments, as access does.
    if (path.length && (!children.length || command.registeredArguments.length)) names.push(path.join(" "));
    for (const child of children) visit(child, [...path, child.name()]);
  })(buildProgram(), []);
  return names;
}
it("has a row for every visible command", () => {
  expect(Object.keys(commands).sort(), "Add each new command to the table above, with its exit codes.").toEqual(visible().sort());
});

function fill(dir: string, server: FakeServer, slug: string, args: string[] = []) {
  const folder = join(dir, "linked");
  put(folder, "index.html", html);
  put(folder, LINK_FILE, JSON.stringify({ base: server.url, slug, versionId: "ver_1", kind: "single", files: {} }));
  const words: Record<string, string> = { SLUG: slug, FOLDER: folder, NEW: join(dir, "new"), FILE: put(dir, "page.html", html), ROWS: put(dir, "rows.json", '[{"id":1}]'), BATCH: put(dir, "batch.json", '[{"action":"delete","path":"docs/one"}]'), CONFIG: put(dir, "server.yaml", "version: 1\n"),
    APP: server.url + "/oauth/authorize?client_id=x", INVITATION: server.url + "/v/app_12345678901234567890123456789012",
    FILING: put(dir, "folders.json", '{"v":1,"folders":[],"assign":{}}') };
  return args.map(arg => words[arg] ?? arg);
}

const marked = (name: string) => !changes(name.split(" ").reduce((group, word) => group.commands.find(row => row.name() === word)!, buildProgram()));
for (const [name, { args }] of Object.entries(commands)) if (marked(name)) it(`${name}: changes nothing, as help --json says`, async ({ dir, server }) => {
  const { slug } = await owner(server).createPaste(html);
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", /^(admin|workspace) /.test(name) ? server.state.operatorToken : server.state.empowered(["sign-ins"]));
  server.state.requests = [];
  const words = fill(dir, server, slug, args), start = process.cwd();
  // Some save a file where they run.
  process.chdir(dir);
  try { await strict(terminal(), ...name.split(" "), ...words); } finally { process.chdir(start); }
  expect(server.state.requests.filter(({ method, path }) => method !== "GET" && !/\/data\/(read|runtime)$/.test(path))).toEqual([]);
  expect(server.state.reasons).toEqual([]);
});

for (const [name, { args, refused, missing }] of Object.entries(commands)) {
  if (typeof refused === "number") it(`${name}: a token the server does not know exits ${refused}`, async ({ dir, server }) => {
    const { slug } = await owner(server).createPaste(html);
    signIn(server, badToken);
    // These never send the everyday sign-in, see powers.test.ts. A sign-in would not help while RESLOPE_TOKEN is set.
    const administers = /^(admin |workspace (?!list$)|tokens (?!create$)|apps |connectors (disconnect|set-key|approve|connect)$)/.test(name);
    if (administers) vi.stubEnv("RESLOPE_TOKEN", badToken);
    const { code, error, err } = await strict(terminal(), ...name.split(" "), ...fill(dir, server, slug, args));
    expect(code, err.join("\n")).toBe(refused);
    if (refused) expect(error).toEqual({ code: "token_unknown", message: expect.any(String), ...!administers && { next: "reslope login --base " + server.url } });
    else expect(err.join("\n")).toContain("does not accept the stored token");
    // Only these commands may send the reason of an administrator. The others below access look for the artifact first, without it.
    expect(server.state.reasons).toHaveLength(/^admin artifacts (export$|versions$|access links )/.test(name) ? 1 : 0);
  });
  if (typeof missing === "number") it(`${name}: an artifact that does not exist exits ${missing}`, async ({ dir, server }) => {
    signIn(server);
    const { code, value, error, err } = await strict(terminal(), ...name.split(" "), ...fill(dir, server, "nowhere", args));
    expect(code, err.join("\n")).toBe(missing);
    expect(value).toBeUndefined();
    const message = name.startsWith("templates ") ? /Template or source not found/ : /(site|artifact) not found/;
    expect(error).toMatchObject({ code: "not_found", message: expect.stringMatching(message) });
    expect(server.state.reasons).toEqual([]);
  });
  it(`${name}: an unknown option exits 2`, async ({ dir, server }) => {
    signIn(server);
    const { code, value, error } = await strict(terminal(), ...name.split(" "), ...fill(dir, server, "nowhere", args), "--no-such-option");
    expect(code).toBe(2);
    expect(value).toBeUndefined();
    expect(error).toMatchObject({ code: "usage", message: expect.stringContaining("--no-such-option"), next: `reslope ${name} --help` });
    expect(server.state.requests).toEqual([]);
  });
}

it("keeps the texts of a failure and adds why the token matters", async ({ server }) => {
  signIn(server);
  const cli = terminal();
  expect((await cli("read", "nowhere")).err).toEqual(["error 404: site not found"]);
  expect((await cli("grep", "Tide", "nowhere")).err).toEqual(["site not found"]);
  vi.stubEnv("RESLOPE_TOKEN", badToken);
  const { code, err } = await cli("read", "nowhere");
  expect(code).toBe(3);
  expect(err).toEqual(["error 404: site not found", expect.stringContaining("Replace RESLOPE_TOKEN or unset it")]);
  // Signing in would change nothing while the variable is set.
  expect((await strict(cli, "read", "nowhere")).error).not.toHaveProperty("next");
});

it("asks about the token once, and not when the server already refused it", async ({ server }) => {
  signIn(server, badToken);
  const asked = () => server.state.requests.filter(request => request.path === "/api/v1/auth/me").length;
  await terminal()("read", "nowhere");
  expect(asked()).toBe(1);
  await terminal()("find");
  expect(asked()).toBe(1);
});

it("treats a token of another kind as refused, but not one an old server cannot place", async ({ server }) => {
  vi.stubEnv("RESLOPE_TOKEN", "pasted-by-mistake");
  const cli = terminal();
  expect((await strict(cli, "--base", server.url, "whoami"))).toMatchObject({ code: 3, value: { tokenStatus: "unidentified" }, error: { code: "token_unknown" } });
  expect((await strict(cli, "--base", server.url, "read", "nowhere")).code).toBe(3);
  const old = terminal({ fetch: async url => String(url).endsWith("/auth/me") ? Response.json({ user: null }) : Response.json({ error: "site not found" }, { status: 404 }) });
  expect((await strict(old, "--base", server.url, "whoami")).code).toBe(0);
  expect((await strict(old, "--base", server.url, "read", "nowhere")).code).toBe(1);
});

it("reads a public artifact with a refused token and warns", async ({ server }) => {
  const client = owner(server), { slug } = await client.createPaste(html);
  await client.setVisibility(slug, "public");
  signIn(server, badToken);
  const { code, value, err } = await strict(terminal(), "read", slug);
  expect({ code, value }).toMatchObject({ code: 0, value: { slug } });
  expect(err).toEqual([expect.stringContaining("Sign in again: reslope login --base " + server.url)]);
  // Reading works for a visitor. Managing needs the account.
  expect((await strict(terminal(), "lifecycle", "set", slug, "retired")).code).toBe(3);
  expect((await strict(terminal(), "edit", slug, "-", "--file", "index.html", "--expected-version", "ver_1")).code).toBe(3);
});

it("a link that does not open says what is missing as one error, and a passcode that was not needed leaves one value", async ({ dir, server }) => {
  const client = owner(server), { slug } = await client.createPaste(html), code = put(dir, "code.txt", "TIDE99"), cli = terminal();
  const link = async (policy: "public" | "login" | "passcode") => (await client.createShare(slug, { policy, ...policy === "passcode" && { passcode: "TIDE42" } })).url;
  writeStoredConfig({ baseUrl: server.url });
  const [open, login, locked] = [await link("public"), await link("login"), await link("passcode")];
  expect(await strict(cli, "info", login)).toMatchObject({ code: 3, value: undefined, error: { code: "sign_in_required", next: "reslope login --base " + server.url } });
  expect(await strict(cli, "info", locked)).toMatchObject({ code: 1, value: undefined, error: { code: "passcode_required" } });
  expect(await strict(cli, "info", locked, "--passcode-file", code)).toMatchObject({ code: 1, value: undefined, error: { code: "wrong_passcode" } });
  expect(await strict(cli, "info", "https://other.example.test/s/bay")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(await strict(cli, "info", open, "--passcode-file", code)).toMatchObject({ code: 0, value: { slug }, err: [expect.stringContaining("was not used")] });
});

it("whoami reports a refused token on standard output and exits 3", async ({ server }) => {
  signIn(server, badToken);
  const { code, value, error } = await strict(terminal(), "whoami");
  expect({ code, value, error }).toMatchObject({ code: 3, value: { tokenStatus: "token_unknown", user: null }, error: { code: "token_unknown" } });
  const plain = await terminal()("whoami");
  expect(plain.code).toBe(3);
  expect(plain.out.at(-1)).toContain("not known to this server");
  expect(plain.err).toEqual([]);
});

it("prints one JSON value for login and skill", async ({ server }) => {
  const login = await strict(terminal(), "--base", server.url, "login", "--no-open");
  expect(login).toMatchObject({ code: 0, value: { signedIn: true, baseUrl: server.url } });
  expect(login.err[0]).toContain("ABCD-EFGH");
  expect((await strict(terminal(), "skill")).value).toEqual({ content: expect.stringContaining("**Base URL**") });
});

it("tells a connector that failed from a declaration that changed during the run", async ({ dir }) => {
  vi.stubEnv("RESLOPE_TOKEN", "ahp_member");
  const answer = (status: number, code: string) => terminal({ fetch: async () => Response.json({ error: "The connector run failed", code }, { status }) });
  for (const [status, code, exit] of [[502, "failed", 1], [409, "needs_approval", 1], [409, "busy", 1], [409, "superseded", 4]] as const) {
    const result = await strict(answer(status, code), "--base", "https://shelf.example.test", "connectors", "run", "bay", "metrics");
    expect(result).toMatchObject({ code: exit, value: undefined, error: { code } });
  }
});

it("set exits 5 only when something was saved", async ({ server }) => {
  const { slug } = await owner(server).createPaste(html);
  signIn(server);
  const cli = terminal();
  const nothing = await strict(cli, "set", slug, "--folder", "fld_missing");
  expect(nothing).toMatchObject({ code: 1, value: undefined, error: { code: "not_found" } });
  expect(nothing.error!.message).toMatch(/^Nothing was saved \(folder: /);
  const some = await strict(cli, "set", slug, "--title", "Wind", "--folder", "fld_missing");
  expect(some).toMatchObject({ code: 5, value: { title: "Wind", failures: [expect.stringMatching(/^folder: /)] }, error: { code: "partly_done" } });
});

it("update exits 5 when it renamed the artifact but could not describe it", async ({ server }) => {
  const { slug } = await owner(server).createPaste(html), name = await connect(server);
  const cli = terminal({ fetch: async (url, init) => String(url).endsWith("/description") ? Response.json({ error: "refused" }, { status: 400 }) : fetch(url, init) });
  const both = await strict(cli, "update", slug, "--title", "Wind", "--description", "It's weekly");
  expect(both).toMatchObject({ code: 5, value: { title: "Wind" }, error: { code: "partly_done", next: `reslope --account=${name} set --description='It'\\''s weekly' ${slug}` } });
  expect((await strict(cli, "update", slug, "--description", "Weekly")).code).toBe(1);
});

it("an import exits 5 once a batch is saved, and with the cause before that", async ({ dir }) => {
  vi.stubEnv("RESLOPE_TOKEN", "ahp_member");
  const importing = (saved: number) => {
    let batches = 0;
    return strict(terminal({ stdin: JSON.stringify(Array.from({ length: 51 }, (_, id) => ({ id }))), fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.action === "list") return Response.json({ documents: [], cursor: null });
      if (batches++ >= saved) return Response.json({ error: "stale", current_version: 3 }, { status: 409 });
      return Response.json({ generation: 1, writes: body.writes.map(({ path }: { path: string }) => ({ path })) });
    } }), "--base", "https://shelf.example.test", "data", "import", "bay", "docs", "-", "--id-field", "id");
  };
  expect(await importing(1)).toMatchObject({ code: 5, value: { written: 50, unconfirmed_batch: 2 }, error: { code: "partly_done" } });
  expect(await importing(0)).toMatchObject({ code: 4, value: { written: 0, unconfirmed_batch: 1 }, error: { code: "conflict" } });
});

it("names a command that continues after a conflict or a saved part", async ({ dir, server }) => {
  const client = owner(server), { slug } = await client.createPaste(html), name = await connect(server);
  const file = put(dir, "page.html", html);
  expect((await strict(terminal(), "update", slug, file, "--expected-version", "ver_old")).error).toMatchObject({ code: "version_conflict", next: `reslope --account=${name} info ${slug}` });
  const refuse = terminal({ fetch: async (url, init) => /\/shares$/.test(String(url)) ? Response.json({ error: "refused" }, { status: 403 }) : fetch(url, init) });
  const partly = await strict(refuse, "publish", file, "--share", "login");
  // An agent runs this as it stands, so it must not open the link to everybody.
  const command = `reslope --account=${name} access links create --policy login ${partly.value.slug}`;
  expect(partly).toMatchObject({ code: 5, error: { code: "partly_done", next: command, message: expect.stringMatching(/ Create one with: .*$/) } });
  expect(partly.error!.message.endsWith("Create one with: " + command)).toBe(true);
  expect((await refuse("publish", file, "--share", "login")).err.join("\n")).toContain(" --policy login ");
  const undescribed = terminal({ fetch: async (url, init) => /\/description$/.test(String(url)) ? Response.json({ error: "refused" }, { status: 403 }) : fetch(url, init) });
  const { error } = await strict(undescribed, "publish", file, "--description", "Tide table");
  expect(error!.next).toMatch(/ set --description='Tide table' /);
  expect(error!.message.endsWith("Set it with: " + error!.next)).toBe(true);
});

it("finding no match is the one exit 1 without an error", async ({ dir }) => {
  const cli = terminal({ fetch: async () => Response.json({ count: 0, matches: [] }) });
  expect(await cli("--base", "https://shelf.example.test", "--json", "grep", "Wind", "bay")).toEqual({ code: 1, out: [JSON.stringify({ count: 0, matches: [] })], err: [] });
});

it("says which command is missing, and where no server is set", async ({ dir }) => {
  expect(await strict(terminal(), "folders")).toMatchObject({ code: 2, error: { code: "usage", message: "Choose a command: list, create, rename, tags, delete, export, import, sharing, share, unshare", next: "reslope folders --help" } });
  expect(await strict(terminal(), "find")).toMatchObject({ code: 2, error: { code: "no_server" } });
  expect(await strict(terminal(), "--account", "nobody", "find")).toMatchObject({ code: 2, error: { code: "connection", next: "reslope accounts" } });
});

for (const visibility of [undefined, "team"]) it("push saves the description" + (visibility ? " together with --visibility" : ""), async ({ dir, server }) => {
  signIn(server);
  const folder = join(dir, "report"), flags = visibility ? ["--visibility", visibility] : [];
  put(folder, "index.html", html);
  put(folder, "style.css", "body {}");
  const push = async (text: string) => {
    const { code, value, err } = await strict(terminal(), "push", folder, "--description", text, ...flags);
    expect(code, err.join("\n")).toBe(0);
    expect(value.description).toBe(text);
    const page = server.state.sites.get(value.slug)!;
    expect(page.description).toBe(text);
    if (visibility) expect(page.visibility).toBe(visibility);
  };
  await push("First");
  put(folder, "index.html", html + "again");
  await push("Second");
});

it("never prints the share token, and says where the next page needs it", async ({ dir }) => {
  const secret = "link-for-review", base = "https://shelf.example.test";
  const cli = terminal({ fetch: async url => Response.json(String(url).includes("/grep")
    ? { count: 1, matches: [{ slug: "bay", at: "p1", before: "", match: "Tide", after: "" }], next: "more", versionId: "ver_1" }
    : { slug: "bay", url: "/s/bay", text: "Tide", next: "c4", truncated: true, total: 9, versionId: "ver_1" }) });
  for (const json of [[], ["--json"]]) for (const args of [["grep", "Tide", "bay"], ["read", "bay"]]) {
    const { code, out, err } = await cli("--base", base, "--tenant", "north", "--share-token", secret, ...json, ...args);
    const text = err.join("\n");
    expect(code, text).toBe(0);
    expect(out.join("\n") + text).not.toContain(secret);
    if (json.length && args[0] === "read") continue; // The JSON answer has the cursor.
    expect(text).toContain(`reslope --base=${base} --tenant=north `);
    expect(text).toContain("set RESLOPE_SHARE_TOKEN");
  }
  const conflict = terminal({ fetch: async () => Response.json({ error: "stale", currentVersionId: "ver_2" }, { status: 409 }) });
  vi.stubEnv("RESLOPE_TOKEN", "ahp_member");
  const { error, err } = await strict(conflict, "--base", base, "--share-token", secret, "delete", "bay");
  expect(err.join("\n")).not.toContain(secret);
  expect(error).toMatchObject({ next: `reslope --base=${base} info bay`, message: expect.stringContaining("set RESLOPE_SHARE_TOKEN") });
});

it("next reaches the same server and account after another connection became current", async ({ server }) => {
  const { slug } = await owner(server).createPaste(html), other = await startFakeServer();
  try {
    const name = await connect(server);
    const refuse = terminal({ fetch: async (url, init) => /\/description$/.test(String(url)) ? Response.json({ error: "later" }, { status: 503 }) : fetch(url, init) });
    const update = ["update", slug, "--title", "Wind", "--description", "Weekly"];
    const { error } = await strict(refuse, ...update);
    const elsewhere = await connect(other, "bob@example.com");
    await useAccount(elsewhere);
    expect(error!.next).toBe(`reslope --account=${name} set --description=Weekly ${slug}`);
    expect((await terminal()(...error!.next!.split(" ").slice(1))).code).toBe(0);
    expect(server.state.sites.get(slug)!.description).toBe("Weekly");
    // The next shell command may not have the variables, and would then write as somebody else.
    vi.stubEnv("RESLOPE_URL", server.url);
    vi.stubEnv("RESLOPE_TOKEN", server.token());
    const once = (await strict(refuse, "--tenant", "tenant_9", ...update)).error!;
    expect(once).not.toHaveProperty("next");
    expect(once.message).toContain(`Set it with: reslope --base=${server.url} --tenant=tenant_9 set --description=Weekly ${slug} (with the same RESLOPE_TOKEN)`);
  } finally { await other.close(); }
});

it("push exits 5 when the artifact is saved but the folder cannot be linked", async ({ dir, server }) => {
  const name = await connect(server), folder = join(dir, "report"), file = join(folder, LINK_FILE);
  put(folder, "index.html", html);
  chmodSync(folder, 0o555);
  const first = await strict(terminal(), "push", folder).finally(() => chmodSync(folder, 0o755));
  const { slug } = first.value;
  expect(existsSync(file)).toBe(false);
  expect(first).toMatchObject({ code: 5, value: { slug, versionId: latest(server, slug).id, created: true, siteUrl: expect.stringContaining(slug) },
    error: { code: "partly_done", message: expect.stringContaining("Do not push the folder again"), next: `reslope --account=${name} pull ${slug} ./${slug}` } });

  await terminal()("pull", slug, join(dir, "copy"));
  const copy = join(dir, "copy"), link = join(copy, LINK_FILE);
  put(copy, "index.html", html + "again");
  chmodSync(link, 0o444);
  const second = await strict(terminal(), "push", copy);
  expect(second).toMatchObject({ code: 5, value: { slug, created: false, versionId: latest(server, slug).id } });
  const command = `reslope --account=${name} pull --take-server ${copy}`;
  expect(second.error!.message).toContain(command);
  expect(second.error).not.toHaveProperty("next"); // It drops later changes, so a person decides.

  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", server.token());
  const other = join(dir, "other");
  put(other, "index.html", html);
  chmodSync(other, 0o555);
  const once = await strict(terminal(), "push", other).finally(() => chmodSync(other, 0o755));
  expect(once.error!.message).toContain("(with the same RESLOPE_TOKEN)");
  expect(once.error).not.toHaveProperty("next"); // It would run as the stored account.
});

it("push keeps the reason when the same publication still runs, and names no version it has not seen", async ({ dir, server }) => {
  const { slug } = await owner(server).createPaste(html);
  await connect(server);
  const folder = join(dir, "linked"), versionId = latest(server, slug).id;
  put(folder, "index.html", html + "again");
  put(folder, LINK_FILE, JSON.stringify({ base: server.url, slug, versionId, kind: "single", files: {} }));
  const answer = (body: object) => terminal({ fetch: async (url, init) => init?.method && init.method !== "GET" && !/device|resolve/.test(String(url))
    ? Response.json({ error: "Publication effects are in progress; retry the same request", ...body }, { status: 409 }) : fetch(url, init) });
  const running = await strict(answer({ code: "operation_in_progress" }), "push", folder, "--visibility", "team");
  expect(running).toMatchObject({ code: 1, value: undefined, error: { code: "operation_in_progress", message: expect.stringContaining("Run the same command again") } });
  expect(running.error).not.toHaveProperty("next");
  const unclear = await strict(answer({}), "push", folder);
  expect(unclear).toMatchObject({ code: 4, error: { code: "conflict" } });
  expect(running.error!.message + unclear.error!.message).not.toMatch(/<id>|newer version/);
  // A read shows the newer version when the answer does not.
  latest(server, slug).id = "ver_later";
  expect((await strict(answer({}), "push", folder)).error!.message).toContain("newer version ver_later");
});

it("tells an accepted operator token from a refused one after a 401", async ({ dir }) => {
  const base = "https://shelf.example.test";
  vi.stubEnv("RESLOPE_TOKEN", "operator-secret");
  const listing = (me: () => Response) => strict(terminal({ fetch: async url => String(url).endsWith("/auth/me") ? me()
    : Response.json({ error: "Please sign in first" }, { status: 401 }) }), "--base", base, "folders", "list");
  const accepted = await listing(() => Response.json({ user: null, operator: true }));
  expect(accepted).toMatchObject({ code: 1, error: { code: "personal_sign_in_required", message: expect.stringContaining("needs a personal sign-in") } });
  expect(await listing(() => Response.json({ user: null, operator: false }))).toMatchObject({ code: 3, error: { code: "token_unknown" } });
  expect(await listing(() => Response.json({ error: "down" }, { status: 500 }))).toMatchObject({ code: 3, error: { code: "sign_in_required" } });
});

it("whoami names the real reason for a refused token", async ({ dir }) => {
  const base = "https://shelf.example.test";
  const ask = (answer: () => Response) => strict(terminal({ fetch: async () => answer() }), "--base", base, "whoami");
  const refused = (code: string) => () => Response.json({ error: "refused", code }, { status: 401 });
  const unknown = () => Response.json({ user: null, operator: false });
  vi.stubEnv("RESLOPE_TOKEN", "pasted-by-mistake");
  expect(await ask(unknown)).toMatchObject({ code: 3, value: { tokenStatus: "unidentified" }, error: { code: "token_unknown", message: "the token in RESLOPE_TOKEN is not known to this server: replace it or unset RESLOPE_TOKEN" } });
  expect((await ask(refused("token_expired"))).error!.message).toContain("has expired");
  expect((await ask(refused("token_revoked"))).error!.message).toContain("was revoked");
  vi.stubEnv("RESLOPE_TOKEN", undefined);
  writeStoredConfig({ baseUrl: base });
  writeToken(base, "ahp_old");
  expect(await ask(refused("token_expired"))).toMatchObject({ value: { tokenStatus: "token_expired" }, error: { message: "the stored token has expired: run `reslope login` again" } });
});

it("prints help as one JSON value and leaves --version alone", async ({ dir }) => {
  const cli = terminal();
  for (const args of [["info", "--help"], ["comments", "add", "--help"], ["--help"]])
    expect(await strict(cli, ...args), args.join(" ")).toMatchObject({ code: 0, value: { help: expect.stringContaining("Usage: reslope") }, err: [] });
  const plain = await cli("info", "--help");
  expect((await strict(cli, "info", "--help")).value.help.trimEnd()).toBe(plain.out.join("\n").trimEnd());
  expect(await cli("help", "info")).toEqual(plain);
  const version = await cli("--version");
  expect(await cli("--json", "--version")).toEqual(version);
  expect(version.out).toEqual([expect.stringMatching(/^\d+\.\d+\.\d+/)]);
});

it("treats an address that is not http or https as wrong usage", async ({ dir }) => {
  for (const base of ["ftp://example.org", "not an address"])
    expect(await strict(terminal(), "--base", base, "info", "bay")).toMatchObject({ code: 2, error: { code: "usage", message: expect.stringContaining("Base URL"), next: "reslope info --help" } });
});

it("tells apart a shared folder that is gone, needs a sign-in, or has nothing for me, and never asks another server", async ({ server }) => {
  const find = (token: string | null, link: string) => {
    vi.stubEnv("RESLOPE_TOKEN", undefined);
    return administrator(server, { token }, "find")("--collection", link, "--json");
  };
  server.state.collections.set("tok_1", identity => ({ state: identity ? "empty" : "login", items: [] }));
  const ann = server.token("ann@example.com");
  expect(await find(ann, "tok_1")).toMatchObject({ code: 0, value: { state: "empty", artifacts: [] } });
  expect(await find(null, "tok_1")).toMatchObject({ code: 3, value: undefined, error: { code: "sign_in_required", next: expect.stringContaining("reslope login") } });
  expect(await find("ahp_unknown", "tok_1")).toMatchObject({ code: 3, value: undefined, error: { code: "token_unknown" } });
  for (const token of [ann, null]) expect(await find(token, "tok_gone")).toMatchObject({ code: 1, value: undefined, error: { code: "collection_unavailable" } });
  server.state.requests = [];
  for (const link of ["https://other.example/c/tok_secret", server.url + "/s/tok_secret", server.url.replace("http:", "https:") + "/c/tok_secret", "other.example/c/tok_secret"]) {
    const { code, error } = await find(ann, link);
    expect([code, error.code]).toEqual([2, "usage"]);
    expect(error.message).not.toContain("tok_secret");
  }
  expect(server.state.requests).toEqual([]);
});

it("says how to go on when the server knows the publication key with other files", async ({ dir, server }) => {
  signIn(server);
  const cli = terminal({ fetch: async (input, init) => (init?.method ?? "GET") === "GET" ? fetch(input, init)
    : Response.json({ error: "The operation key was reused with different publication arguments", code: "idempotency_conflict" }, { status: 409 }) });
  const { code, error } = await strict(cli, "publish", put(dir, "page.html", html), "--operation-key", "coast");
  expect(code).toBe(4);
  expect(error).toMatchObject({ code: "idempotency_conflict", message: expect.stringMatching(/an upload that was cancelled\. This attempt published nothing\..*reslope uploads operation KEY.*new --operation-key/) });
});
