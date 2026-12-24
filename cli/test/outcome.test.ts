import { join } from "node:path";
import { expect, vi } from "vitest";
import { buildProgram, run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { writeStoredConfig, writeToken } from "../src/config.js";
import { LINK_FILE } from "../src/link.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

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
const owner = (server: FakeServer) => new ReslopeClient({ baseUrl: server.url, token: server.token(), sleep: async () => {} });

/**
 * Every visible command. SLUG is an artifact, FILE a page and FOLDER a folder linked to the artifact.
 * `refused` is the exit code with a token that the server does not know, `missing` with an artifact that does not exist.
 * A text instead of a code says why the case cannot happen.
 */
const none = "names no artifact", local = "does not use the token";
const commands: Record<string, { args?: string[]; refused: number | string; missing: number | string }> = {
  "login": { refused: local, missing: none },
  "logout": { refused: local, missing: none },
  "whoami": { refused: 3, missing: none },
  "accounts list": { refused: local, missing: none },
  "accounts use": { args: ["name"], refused: local, missing: none },
  "accounts remove": { args: ["name"], refused: local, missing: none },
  "publish": { args: ["FILE"], refused: 3, missing: none },
  "access": { args: ["SLUG"], refused: 3, missing: 1 },
  "access links create": { args: ["SLUG"], refused: 3, missing: 1 },
  "access links revoke": { args: ["SLUG", "share_1"], refused: 3, missing: 1 },
  "update": { args: ["SLUG", "FILE", "--expected-version", "ver_1"], refused: 3, missing: 1 },
  "push": { args: ["FOLDER"], refused: 3, missing: 1 },
  "pull": { args: ["SLUG", "NEW"], refused: 3, missing: 1 },
  "status": { args: ["FOLDER"], refused: 3, missing: 1 },
  "versions list": { args: ["SLUG"], refused: 3, missing: 1 },
  "versions restore": { args: ["SLUG", "ver_1"], refused: 3, missing: 1 },
  "versions official": { args: ["SLUG", "ver_1"], refused: 3, missing: 1 },
  "lifecycle set": { args: ["SLUG", "retired"], refused: 3, missing: 1 },
  "edit": { args: ["SLUG", "index.html", "--old", "Tide", "--new", "Wind", "--expected-version", "ver_1"], refused: 3, missing: 1 },
  "fork": { args: ["SLUG"], refused: 3, missing: 1 },
  "info": { args: ["SLUG"], refused: 3, missing: 1 },
  "find": { refused: 3, missing: none },
  "tags": { args: ["SLUG", "type:report"], refused: 3, missing: 1 },
  "set": { args: ["SLUG", "--title", "Wind", "--description", "Weekly"], refused: 3, missing: 1 },
  "preview": { args: ["SLUG"], refused: 3, missing: 1 },
  "folders list": { refused: 3, missing: none },
  "grep": { args: ["Tide", "SLUG"], refused: 3, missing: 1 },
  "outline": { args: ["SLUG"], refused: 3, missing: 1 },
  "read": { args: ["SLUG"], refused: 3, missing: 1 },
  "comments list": { args: ["SLUG"], refused: 3, missing: 1 },
  "comments read": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "comments context": { args: ["SLUG", "thread"], refused: 3, missing: 1 },
  "export": { args: ["SLUG"], refused: 3, missing: 1 },
  "connectors status": { args: ["SLUG"], refused: 3, missing: 1 },
  "connectors run": { args: ["SLUG", "metrics"], refused: 3, missing: 1 },
  "data ls": { args: ["SLUG"], refused: 3, missing: 1 },
  "data get": { args: ["SLUG", "docs/one"], refused: 3, missing: 1 },
  "data query": { args: ["SLUG", "docs"], refused: 3, missing: 1 },
  "data set": { args: ["SLUG", "docs/one", "{}"], refused: 3, missing: 1 },
  "data import": { args: ["SLUG", "docs", "ROWS", "--id-field", "id"], refused: 3, missing: 1 },
  "data export": { args: ["SLUG"], refused: 3, missing: 1 },
  "data snapshots": { args: ["SLUG"], refused: 3, missing: 1 },
  "data restore": { args: ["SLUG", "1", "--if-generation", "2"], refused: 3, missing: 1 },
  "delete": { args: ["SLUG"], refused: 3, missing: 1 },
  "mcp": { refused: "keeps running and answers each call with the reason", missing: none },
  "skill": { refused: 0, missing: none },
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
  const words: Record<string, string> = { SLUG: slug, FOLDER: folder, NEW: join(dir, "new"), FILE: put(dir, "page.html", html), ROWS: put(dir, "rows.json", '[{"id":1}]') };
  return args.map(arg => words[arg] ?? arg);
}

for (const [name, { args, refused, missing }] of Object.entries(commands)) {
  if (typeof refused === "number") it(`${name}: a token the server does not know exits ${refused}`, async ({ dir, server }) => {
    const { slug } = await owner(server).createPaste(html);
    signIn(server, badToken);
    const { code, error, err } = await strict(terminal(), ...name.split(" "), ...fill(dir, server, slug, args));
    expect(code, err.join("\n")).toBe(refused);
    if (refused) expect(error).toMatchObject({ code: "token_unknown", next: "reslope login --base " + server.url });
    else expect(err.join("\n")).toContain("does not accept the stored token");
  });
  if (typeof missing === "number") it(`${name}: an artifact that does not exist exits ${missing}`, async ({ dir, server }) => {
    signIn(server);
    const { code, value, error, err } = await strict(terminal(), ...name.split(" "), ...fill(dir, server, "nowhere", args));
    expect(code, err.join("\n")).toBe(missing);
    expect(value).toBeUndefined();
    expect(error).toMatchObject({ code: "not_found", message: expect.stringContaining("site not found") });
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
  const { slug } = await owner(server).createPaste(html);
  signIn(server);
  const cli = terminal({ fetch: async (url, init) => String(url).endsWith("/description") ? Response.json({ error: "refused" }, { status: 400 }) : fetch(url, init) });
  const both = await strict(cli, "update", slug, "--title", "Wind", "--description", "It's weekly");
  expect(both).toMatchObject({ code: 5, value: { title: "Wind" }, error: { code: "partly_done", next: `reslope set --description='It'\\''s weekly' ${slug}` } });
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
  const client = owner(server), { slug } = await client.createPaste(html);
  signIn(server);
  const file = put(dir, "page.html", html);
  expect((await strict(terminal(), "update", slug, file, "--expected-version", "ver_old")).error).toMatchObject({ code: "version_conflict", next: "reslope info " + slug });
  const refuse = terminal({ fetch: async (url, init) => /\/shares$/.test(String(url)) ? Response.json({ error: "refused" }, { status: 403 }) : fetch(url, init) });
  const partly = await strict(refuse, "publish", file, "--share", "login");
  // An agent runs this as it stands, so it must not open the link to everybody.
  expect(partly).toMatchObject({ code: 5, error: { code: "partly_done", next: "reslope access links create --policy login " + partly.value.slug } });
});

it("finding no match is the one exit 1 without an error", async ({ dir }) => {
  const cli = terminal({ fetch: async () => Response.json({ count: 0, matches: [] }) });
  expect(await cli("--base", "https://shelf.example.test", "--json", "grep", "Wind", "bay")).toEqual({ code: 1, out: [JSON.stringify({ count: 0, matches: [] })], err: [] });
});

it("says which command is missing, and where no server is set", async ({ dir }) => {
  expect(await strict(terminal(), "folders")).toMatchObject({ code: 2, error: { code: "usage", message: "Choose a command: list", next: "reslope folders --help" } });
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
