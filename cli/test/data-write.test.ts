import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { API_VERSION, API_VERSION_HEADER } from "../src/api-paths.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { controls, nasty } from "./administrator.js";

const base = "https://example.test/mounted";
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "artifact-cli-data-write-"));
  for (const [key, value] of Object.entries({ RESLOPE_CONFIG_DIR: dir, RESLOPE_TOKEN: "fixture-token", RESLOPE_TENANT: "", RESLOPE_SHARE_TOKEN: "" })) vi.stubEnv(key, value);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

type Body = Record<string, any>;
type Stored = { version: number; data: Body; updated_by?: string | null };
/** Shared data that answers as src/lib/application/artifact-data.ts does, for a token: versions are required and checked. `before` runs ahead of each call. */
function store(docs: Record<string, Stored>, { before, after, names, readOnly }: { before?: (body: Body) => Response | void; after?: (body: Body) => void; names?: Record<string, Body> | null; readOnly?: boolean } = {}) {
  const calls: { action: string; body: Body; key: string | null; version: string | null }[] = [], refuse = (error: string, status = 400, more = {}) => Response.json({ error, ...more }, { status });
  let generation = 8;
  function change(body: Body): Response {
    if (readOnly) return refuse("Data write is not allowed.");
    const draft = structuredClone(docs), done: Body[] = [];
    for (const row of body.action === "batch" ? body.writes : [body]) {
      const there = draft[row.path];
      if (there && row.if_version === undefined) return refuse("if_version is required for existing documents.");
      if (row.if_version !== undefined && row.if_version !== there?.version) return refuse("Document version does not match if_version.", 409, { code: "conflict", current_version: there?.version });
      if (row.action === "acquire" && there?.data.held) return Response.json({ generation, acquired: false, writes: [] });
      if (!there && !["set", "acquire"].includes(row.action)) return refuse("Document does not exist.");
      const version = (there?.version ?? 100) + 1;
      if (row.action === "delete") delete draft[row.path];
      else draft[row.path] = { version, data: row.action === "str_replace" ? { ...there.data, [row.data.field]: there.data[row.data.field].replace(row.data.old, row.data.new) } : row.action === "set" ? row.data : { ...there?.data, ...row.data } };
      done.push({ path: row.path, version });
    }
    for (const path of Object.keys(docs)) delete docs[path];
    Object.assign(docs, draft);
    return Response.json({ generation: ++generation, ...body.action === "acquire" && { acquired: true }, writes: done });
  }
  const send = (async (input: string, init: RequestInit) => {
    const url = new URL(input), body: Body = init.body ? JSON.parse(String(init.body)) : { action: url.pathname.split("/").at(-1) };
    calls.push({ action: body.action, body, key: new Headers(init.headers).get("idempotency-key"), version: url.searchParams.get("version_id") });
    const early = before?.(body);
    if (early) return early;
    if (url.pathname.endsWith("/auth/me")) return Response.json({ user: { id: "ann" }, operator: false });
    const reply = url.pathname.endsWith("/data/write") ? change(body)
      : body.action === "get" ? Response.json({ document: docs[body.path] ? { path: body.path, ...docs[body.path] } : null })
        : body.action === "list" ? Response.json({ documents: Object.entries(docs).filter(([path]) => path.startsWith(body.path + "/")).map(([path, row]) => ({ path, ...row })), cursor: null })
          : body.action === "profiles" ? Response.json({ profiles: names ? body.ids.map((id: string) => names[id] ?? null) : null })
            : Response.json({ generation, collections: [...new Set(Object.keys(docs).map(path => path.split("/")[0]))].map(path => ({ path, count: 1 })), limits: {}, rules: {} });
    after?.(body);
    return reply;
  }) as typeof fetch;
  return { docs, calls, send, writes: () => calls.filter(row => ["set", "update", "str_replace", "delete", "batch", "acquire"].includes(row.action)) };
}
type Options = { stdin?: string; ask?: (question: string) => Promise<string>; group?: string };
async function cli(send: typeof fetch, args: string[], { stdin = "", ask, group = "data" }: Options = {}) {
  const out: string[] = [], err: string[] = [], json = args.includes("--json");
  const code = await run(["--base", base, group, ...args], { out: line => out.push(line), err: line => err.push(line), stdin: async () => stdin, ask },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
  return { code, out: out.join("\n"), err: err.join("\n"), value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: json && code && err.length ? JSON.parse(err.at(-1)!).error : undefined };
}
const lose = (): never => { throw new TypeError("socket closed"); };

it("update merges fields into the version it read, and says so", async () => {
  const data = store({ "docs/one": { version: 3, data: { a: 1, b: 2 } } });
  expect(await cli(data.send, ["update", "slug", "docs/one", '{"a":5}', "--json"])).toMatchObject({ code: 0, value: { generation: 9, writes: [{ path: "docs/one", version: 4 }], if_version: 3, if_version_read: true } });
  expect(data.docs["docs/one"].data).toEqual({ a: 5, b: 2 });
  const { out } = await cli(data.send, ["update", "slug", "docs/one", "-", "--version-id", "ver_1"], { stdin: '{"b":7}' });
  expect(out).toContain("Saved docs/one (version 5), generation 10. The command read version 4 just before");
  expect(data.calls.slice(-2).map(row => row.version)).toEqual(["ver_1", "ver_1"]);

  // With a version from the person, nothing is read, and nothing is said about reading.
  const file = join(dir, "fields.json"), before = data.calls.length;
  writeFileSync(file, '{"c":1}');
  expect((await cli(data.send, ["update", "slug", "docs/one", "--file", file, "--if-version", "5"])).out).toBe("Saved docs/one (version 6), generation 11.");
  expect(data.calls.length).toBe(before + 1);
});

it("update replaces a text in one field, and refuses half a replacement before any request", async () => {
  const data = store({ "docs/one": { version: 3, data: { title: "Low tide" } } });
  expect((await cli(data.send, ["update", "slug", "docs/one", "--field", "title", "--old", "Low", "--new", ""])).code).toBe(0);
  expect(data.writes()[0].body).toEqual({ action: "str_replace", path: "docs/one", if_version: 3, data: { field: "title", old: "Low", new: "" } });
  const { calls, send } = store({});
  for (const args of [["--field", "title"], ["--old", "a", "--new", "b"], ["--field", "t", "--old=", "--new", "b"], ["{}", "--field", "t", "--old", "a", "--new", "b"], [], ["[]"], ["{}", "--if-version", "0"], ["{}", "--operation-key", "a b"]])
    expect((await cli(send, ["update", "slug", "docs/one", ...args])).code, args.join(" ")).toBe(2);
  expect(calls).toEqual([]);
});

it("a change by somebody else between reading and writing ends with exit code 4, and nothing is sent again", async () => {
  for (const [args, nothing] of [[["update", "slug", "docs/one", '{"a":5}'], "Nothing was saved."], [["delete", "slug", "docs/one", "--yes"], "Nothing was deleted."], [["acquire", "slug", "docs/one"], "Nothing was reserved."]] as const) {
    const data = store({ "docs/one": { version: 3, data: { a: 1 } } }, { after: body => { if (body.action === "get") data.docs["docs/one"] = { version: 4, data: { a: "theirs" } }; } });
    const { code, value, error } = await cli(data.send, [...args, "--json"]);
    expect({ code, value, error }).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", next: `reslope --base=${base} data get slug docs/one` } });
    expect(error.message).toBe(nothing + " docs/one changed meanwhile: the command was for version 3, and now it has version 4.");
    expect(data.writes()).toHaveLength(1);
    expect(data.docs["docs/one"]).toEqual({ version: 4, data: { a: "theirs" } });
  }
  // Gone, and created where the command saw nothing.
  const gone = store({ "docs/one": { version: 3, data: {} } }, { after: body => { if (body.action === "get") delete gone.docs["docs/one"]; } });
  expect((await cli(gone.send, ["update", "slug", "docs/one", "{}", "--json"])).error.message).toContain("is not there any more");
  const fresh = store({}, { after: body => { if (body.action === "get") fresh.docs["docs/one"] = { version: 1, data: {} }; } });
  expect(await cli(fresh.send, ["acquire", "slug", "docs/one", "--json"])).toMatchObject({ code: 4, error: { message: expect.stringContaining("There is a document at docs/one already.") } });
});

it("after a lost answer, the exit code is 1, next only reads, and the flags it names never save twice", async () => {
  const data = store({ "docs/one": { version: 3, data: { n: 1 } } }, { after: body => { if (body.action === "update") lose(); } });
  const { code, value, error } = await cli(data.send, ["update", "slug", "docs/one", '{"n":2}', "--version-id", "ver_1", "--json"]);
  expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { next: `reslope --base=${base} data get --version-id=ver_1 slug docs/one` } });
  const [flags, key] = /--if-version=3 --operation-key=(\S+)/.exec(error.message)!;
  expect(error.message).toContain("it may have been saved");
  // Every attempt had the same key and the same version, so the server can tell that it is the same write.
  expect(new Set(data.writes().map(row => row.key))).toEqual(new Set([key]));
  const again = store({ "docs/one": { version: 3, data: {} } });
  await cli(again.send, ["update", "slug", "docs/one", '{"n":2}', ...flags.split(" ")]);
  expect(again.writes()).toMatchObject([{ key, body: data.writes()[0].body }]);

  for (const status of [500, 503, 408]) {
    const down = store({ "docs/one": { version: 3, data: {} }, "docs/two": { version: 1, data: {} } }, { before: body => body.action === "batch" ? Response.json({}, { status }) : undefined });
    const result = await cli(down.send, ["delete", "slug", "docs/one", "docs/two", "--yes", "--json"]);
    expect(result).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: `reslope --base=${base} data ls slug docs` } });
  }
  vi.stubEnv("RESLOPE_SHARE_TOKEN", "");
  const shared = await run(["--base", base, "--share-token", "hidden-token", "data", "update", "slug", "docs/one", "{}"], { out: () => {}, err: line => { expect(line).not.toContain("hidden-token"); if (line.includes("needs the share token")) vi.stubEnv("SEEN", "1"); }, stdin: async () => "" },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: data.send, sleep: async () => {} }));
  expect([shared, process.env.SEEN]).toEqual([1, "1"]);
});

it("delete shows path, version and content, asks, and deletes exactly those versions as one", async () => {
  const docs = () => ({ "docs/one": { version: 3, data: { text: nasty } }, "docs/a:b@c": { version: 9, data: { long: "x".repeat(500) } } }), args = ["delete", "slug", "docs/one", "docs/a:b@c", "docs/one"];
  const data = store(docs()), questions: string[] = [];
  expect(await cli(data.send, args, { ask: async question => { questions.push(question); return "no"; } })).toMatchObject({ code: 1, out: "", err: "Nothing was changed." });
  expect(questions[0]).toMatch(/Delete 2 documents\?\ndocs\/one \(version 3\): \{"text":"Eve[^]*\ndocs\/a:b@c \(version 9\): \{"long":"x+…\n[^]*data snapshots and data restore/);
  expect(questions[0]).not.toMatch(controls);
  for (const flags of [[], ["--json"]]) expect((await cli(data.send, [...args, ...flags], flags.length ? { ask: async () => "yes" } : {})).code).toBe(2);
  const preview = await cli(data.send, [...args, "--dry-run", "--json"]);
  expect(preview.value).toMatchObject({ slug: "slug", dryRun: true, documents: [{ path: "docs/one", version: 3 }, { path: "docs/a:b@c", version: 9 }] });
  expect(data.writes()).toEqual([]);
  expect((await cli(data.send, args, { ask: async () => "yes" })).out).toContain("Deleted:");
  expect(data.writes().map(row => row.body)).toEqual([{ action: "batch", writes: [{ action: "delete", path: "docs/one", if_version: 3 }, { action: "delete", path: "docs/a:b@c", if_version: 9 }] }]);
  expect(data.docs).toEqual({});
});

it("delete sends nothing if one document is not there, or if there are too many", async () => {
  const data = store({ "docs/one": { version: 3, data: {} } });
  expect(await cli(data.send, ["delete", "slug", "docs/one", "docs/none", "--yes", "--json"])).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", message: expect.stringContaining("no document at docs/none,") } });
  expect((await cli(data.send, ["delete", "slug", ...Array.from({ length: 51 }, (_, n) => "docs/" + n), "--yes"])).code).toBe(2);
  expect((await cli(data.send, ["delete", "slug", "", "--yes"])).code).toBe(2);
  expect(data.writes()).toEqual([]);
});

it("batch checks every entry before it sends anything, and names the wrong one", async () => {
  const { calls, send } = store({}), set = { action: "set", path: "docs/one", data: {} };
  for (const [batch, message] of [
    ["{", "valid JSON"], ["{}", "JSON array of 1 to 50"], ["[]", "JSON array of 1 to 50"], [JSON.stringify(Array(51).fill(set)), "JSON array of 1 to 50"],
    [[set, { action: "acquire", path: "docs/two" }], "Entry 2 (docs/two): action"], [[{ ...set, extra: 1 }], "Entry 1 (docs/one): "], [[{ ...set, if_version: "3" }], "Entry 1 (docs/one): if_version"],
    [[set, { ...set, data: [] }], "Entry 2 (docs/one) must be a JSON object"], [[{ action: "set", path: "docs/one" }], "Entry 1 (docs/one): data"], [[{ ...set, data: { text: "x".repeat(262_144) } }], "256 KiB"],
    [Array.from({ length: 5 }, () => ({ ...set, data: { text: "x".repeat(240_000) } })), "1 MiB"],
    [[{ action: "str_replace", path: "docs/one", if_version: 1, data: { field: "a", old: "", new: "b" } }], "Entry 1 (docs/one): data: old"],
    [[{ action: "update", path: "docs/one", data: {} }], "Entry 1 (docs/one) changes a document that exists, so it needs if_version"],
    [[set, { action: "delete", path: "docs/one" }], "Entry 2 (docs/one) deletes a document that is in the batch more than once"],
  ] as const) expect(await cli(send, ["batch", "slug", "-", "--yes", "--json"], { stdin: typeof batch === "string" ? batch : JSON.stringify(batch) }), message).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining(message) } });
  expect(calls).toEqual([]);
});

it("batch writes all or nothing, and asks only when it deletes something", async () => {
  const data = store({ "docs/one": { version: 3, data: { a: 1 } }, "docs/two": { version: 5, data: { b: 2 } } }), file = join(dir, "batch.json");
  writeFileSync(file, JSON.stringify([{ action: "set", path: "docs/new", data: {} }, { action: "update", path: "docs/one", data: { a: 2 }, if_version: 3 }]));
  expect(await cli(data.send, ["batch", "slug", file, "--json"])).toMatchObject({ code: 0, value: { generation: 9, saved: 2, deleted: [], writes: [{ path: "docs/new" }, { path: "docs/one", version: 4 }] } });
  // The new document is there now, and the other one has a new version.
  expect(await cli(data.send, ["batch", "slug", file, "--json"])).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", message: expect.stringContaining("without if_version creates one") } });
  const mixed = JSON.stringify([{ action: "set", path: "docs/x", data: {} }, { action: "delete", path: "docs/two" }]);
  expect((await cli(data.send, ["batch", "slug", "-"], { stdin: mixed })).code).toBe(2);
  const questions: string[] = [], before = data.writes().length;
  expect((await cli(data.send, ["batch", "slug", "-"], { stdin: mixed, ask: async question => { questions.push(question); return ""; } })).code).toBe(1);
  expect(questions[0]).toMatch(/Documents to write: 1\. Documents to delete: 1\.[^]*Deletes docs\/two \(version 5\): \{"b":2\}/);
  expect((await cli(data.send, ["batch", "slug", "-", "--dry-run"], { stdin: mixed })).out).toContain("Nothing was sent");
  const stale = mixed.replace('"docs/two"', '"docs/two","if_version":4');
  expect(await cli(data.send, ["batch", "slug", "-", "--yes", "--json"], { stdin: stale })).toMatchObject({ code: 4, error: { message: expect.stringContaining("docs/two has version 5 now, and the batch wants to delete version 4") } });
  expect(data.writes()).toHaveLength(before);
  expect(await cli(data.send, ["batch", "slug", "-", "--yes", "--json"], { stdin: mixed })).toMatchObject({ code: 0, value: { saved: 1, deleted: [{ path: "docs/two", version: 5 }] } });
  expect(data.writes().at(-1)!.body.writes[1]).toEqual({ action: "delete", path: "docs/two", if_version: 5 });
});

it("acquire reserves for a time, and exits 4 when somebody else has it", async () => {
  const data = store({ "docs/one": { version: 3, data: {} }, "docs/held": { version: 1, data: { held: true } } });
  expect(await cli(data.send, ["acquire", "slug", "docs/one", '{"by":"me"}', "--for", "5m", "--json"])).toMatchObject({ code: 0, value: { acquired: true, ttl_ms: 300_000, if_version: 3, if_version_read: true } });
  expect(data.writes()[0].body).toEqual({ action: "acquire", path: "docs/one", data: { by: "me" }, if_version: 3, ttl_ms: 300_000 });
  const { out } = await cli(data.send, ["acquire", "slug", "docs/new"]);
  expect(out).toContain("Reserved docs/new for 30 seconds");
  expect(out).toContain("anybody who may write can still change or delete it");
  expect(await cli(data.send, ["acquire", "slug", "docs/held", "--json"])).toMatchObject({ code: 4, value: undefined, error: { code: "reserved", message: expect.stringMatching(/Somebody else has reserved docs\/held\. The server does not say who or until when/), next: expect.stringContaining(" data get slug docs/held") } });
  // The server would repeat the answer of an old key, although the time is over.
  expect((await cli(data.send, ["acquire", "slug", "docs/one", "--operation-key", "k"])).code).toBe(2);
  const lost = store({ "docs/one": { version: 3, data: {} } }, { after: body => { if (body.action === "acquire") lose(); } });
  const { error } = await cli(lost.send, ["acquire", "slug", "docs/one", "--json"]);
  expect(error.message).toMatch(/may have been saved[^]*reserve it again, without --if-version and without the JSON/);
  expect(error.message).not.toContain("--operation-key");
  for (const time of ["0s", "11m", "601s", "5", "1h", "-5s"]) expect((await cli(data.send, ["acquire", "slug", "docs/one", "--for=" + time])).code, time).toBe(2);
});

it("explains a refused write once, whatever the reason, and asks about the token", async () => {
  for (const args of [["update", "slug", "docs/one", "{}"], ["delete", "slug", "docs/one", "--yes"], ["batch", "slug", "-"], ["acquire", "slug", "docs/one"]]) {
    const data = store({ "docs/one": { version: 3, data: {} } }, { readOnly: true });
    const { code, value, error } = await cli(data.send, [...args, "--json"], { stdin: '[{"action":"set","path":"docs/x","data":{}}]' });
    expect({ code, value, error }, args[0]).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringContaining("this sign-in may only read"), next: expect.stringMatching(/ data get slug docs\/(one|x)$/) } });
    // The server checks once more after saving, so this is no proof.
    expect(error.message).not.toMatch(/Nothing was/);
    expect(data.writes()).toHaveLength(1);
    expect(data.calls.at(-1)!.action).toBe("me");
  }
  // With a token that has ended, reading again would not help.
  const ended = store({ "docs/one": { version: 3, data: {} } }, { readOnly: true, before: body => body.action === "me" ? Response.json({ user: null, operator: false }) : undefined });
  const { code, error } = await cli(ended.send, ["update", "slug", "docs/one", "{}", "--json"]);
  expect({ code, error }).toMatchObject({ code: 3, error: { code: "token_unknown" } });
  expect(error).not.toHaveProperty("next");
});

it("says that an artifact has no shared data, instead of that it is not there", async () => {
  const send = (async () => Response.json({ error: "site not found" }, { status: 404, headers: { "x-artifact-runtime-db-disabled": "1" } })) as typeof fetch;
  for (const args of [["ls", "slug"], ["update", "slug", "docs/one", "{}"], ["delete", "slug", "docs/one", "--yes"]])
    expect(await cli(send, [...args, "--json"])).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", message: expect.stringContaining("This artifact has no shared data") } });
});

it("profiles names people as far as the server does, and says when it does not", async () => {
  const docs = { "docs/one": { version: 1, data: {}, updated_by: "u_ann" }, "docs/two": { version: 1, data: {}, updated_by: "u_gone" }, "more/one": { version: 1, data: {}, updated_by: "u_ann" } };
  const data = store(docs, { names: { u_ann: { id: "u_ann", name: nasty, email: "ann@example.com" } } });
  expect((await cli(data.send, ["profiles", "slug", "--json"])).value).toEqual({ slug: "slug", profiles: [{ id: "u_ann", name: nasty, email: "ann@example.com" }, { id: "u_gone", name: null }] });
  const { out } = await cli(data.send, ["profiles", "slug", "u_ann", "u_gone"]);
  expect(out).toMatch(/^u_ann {2}Eve.*\(ann@example\.com\)\nu_gone {2}\(no name: /);
  expect(out).not.toMatch(controls);
  const many = Array.from({ length: 101 }, (_, n) => "u_" + n), before = data.calls.length;
  expect((await cli(data.send, ["profiles", "slug", ...many, "--json"])).value.profiles).toHaveLength(101);
  expect(data.calls.slice(before).filter(row => row.action === "profiles").map(row => row.body.ids.length)).toEqual([100, 1]);
  // Withheld: nothing else is read.
  const closed = store(docs, { names: null });
  expect(await cli(closed.send, ["profiles", "slug", "--json"])).toMatchObject({ code: 0, value: { slug: "slug", profiles: null } });
  expect((await cli(closed.send, ["profiles", "slug", "u_ann"])).out).toContain("The server does not give names here");
  expect(closed.calls.map(row => row.action).filter(action => action !== "me")).toEqual(["profiles", "profiles"]);
});

it("ls says when the data last changed, if the server tells, and never fails over it", async () => {
  const described = { generation: 4, collections: [{ path: "docs", count: 1 }], limits: {}, rules: {} }, seen: string[] = [];
  const answering = (freshness: () => Response) => (async (url: string) => { seen.push(new URL(url).pathname.split("/").at(-1)!); return url.includes("/freshness") ? freshness() : Response.json(described); }) as typeof fetch;
  const known = answering(() => Response.json({ updatedAt: Date.UTC(2026, 0, 2) }));
  expect((await cli(known, ["ls", "slug"])).out).toBe("Generation 4\nLast changed: 2026-01-02T00:00:00.000Z\ndocs\t1");
  expect((await cli(known, ["ls", "slug", "--json"])).value).toEqual({ ...described, updated_at: Date.UTC(2026, 0, 2) });
  seen.length = 0;
  // It would count documents that this level does not see.
  expect((await cli(known, ["ls", "slug", "--as", "view", "--json"])).value).toEqual(described);
  expect(seen).not.toContain("freshness");
  for (const failing of [() => Response.json({ error: "site not found" }, { status: 404, headers: { [API_VERSION_HEADER]: API_VERSION } }), () => new Response("", { status: 503 }), lose]) {
    seen.length = 0;
    expect(await cli(answering(failing), ["ls", "slug"])).toMatchObject({ code: 0, out: "Generation 4\ndocs\t1", err: "" });
    expect(seen.filter(name => name === "freshness")).toHaveLength(1);
  }
});

it("connectors show has the whole declaration, but no key, whoever put it there", async () => {
  const connector = { name: "metrics", state: "needs_approval", host: "api.example.com", hint: "WXYZ", addedBy: "user_ann", addedAt: 1000, stoppedReason: null, lastRunAt: null, lastResult: null, nextRunAt: null, lastTrigger: null,
    declaration: { type: "http", host: "api.example.com", every: "1h", run: "interact", auth: { header: "X-Api-Key", prefix: "sk-live-1 " }, requests: { daily: { get: "/v1/daily", query: { days: 7, api_key: "sk-live-2", sig: "sk-live-3", "X-Auth-User": "sk-live-4" }, keep: ["rows"], into: { collection: "live", key: "id" } } } } };
  const model = { name: "summary", state: "live", host: "api.anthropic.com", hint: null, addedAt: null, declaration: { type: "anthropic", every: "1d", requests: { sum: { model: "m", prompt: "Sum it\nup", max_tokens: 100, into: "live/sum" } } } };
  const send = (async () => Response.json({ declarationHash: "0".repeat(64), connectors: [connector, model] })) as typeof fetch, show = (...args: string[]) => cli(send, ["show", "slug", ...args], { group: "connectors" });
  const { out } = await show();
  for (const line of ["metrics: waits for its owner to approve the change", "https://api.example.com (http)", "header: X-Api-Key", "every: 1h", "at least interact", "GET https://api.example.com/v1/daily", '"days":7', 'writes into: {"collection":"live","key":"id"}',
    "prompt: Sum it up", "max_tokens: 100", "at least admin", "usual header of anthropic", base + "/s/slug?panel=live"]) expect(out).toContain(line);
  const { value } = await show("--json");
  expect(value.connectors[0]).toMatchObject({ keyStored: true, declaration: { auth: { header: "X-Api-Key", prefix: "(not shown)" }, requests: { daily: { query: { days: 7, api_key: "(not shown)" } } } } });
  for (const text of [out, JSON.stringify(value)]) expect(text).not.toMatch(/WXYZ|sk-live|user_ann/);
  const plain = (async () => Response.json({ connectors: [{ ...connector, declaration: { ...connector.declaration, auth: undefined } }] })) as typeof fetch;
  expect((await cli(plain, ["show", "slug"], { group: "connectors" })).out).toContain('header: Authorization, after "Bearer "');
  expect((await show("summary", "--json")).value).toMatchObject({ connectors: [{ name: "summary" }], approval: null });
  expect(await show("other", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", message: expect.stringContaining("It has: metrics, summary") } });
});

it("counts the versions that the command adds itself into the size of a batch, before it asks", async () => {
  const docs = { "docs/old": { version: 123_456, data: {} } }, sets = Array.from({ length: 5 }, (_, n) => ({ action: "set", path: "docs/" + n, data: { text: "" } }));
  const batch = (room: number) => {
    const writes = [...sets.map(row => structuredClone(row)), { action: "delete", path: "docs/old" }] as Body[], size = () => Buffer.byteLength(JSON.stringify({ action: "batch", writes }));
    for (const row of writes.slice(0, 5)) row.data.text = "x".repeat(Math.min(230_000, 1024 * 1024 - room - size()));
    expect(size()).toBe(1024 * 1024 - room);
    return JSON.stringify(writes);
  };
  const added = ',"if_version":123456'.length, data = store(docs);
  for (const flag of ["--dry-run", "--yes"]) expect(await cli(data.send, ["batch", "slug", "-", flag, "--json"], { stdin: batch(added - 1) })).toMatchObject({ code: 2, value: undefined, error: { message: expect.stringContaining("1 MiB") } });
  expect(data.writes()).toEqual([]);
  expect((await cli(data.send, ["batch", "slug", "-", "--yes"], { stdin: batch(added) })).code).toBe(0);
});

it("checks the arguments, then the sign-in, and only then reads a file or standard input", async () => {
  vi.stubEnv("RESLOPE_TOKEN", "");
  const { calls, send } = store({}), stdin = vi.fn(async () => "{}"), missing = join(dir, "missing.json");
  const signedOut = (...args: string[]) => run(["--base", base, "data", ...args], { out: () => {}, err: () => {}, stdin }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send }));
  for (const name of ["set", "update", "acquire"]) {
    expect(await signedOut(name, "slug", "docs/one", "-"), name).toBe(3);
    expect(await signedOut(name, "slug", "docs/one", "--file", missing), name).toBe(3);
    expect(await signedOut(name, "slug", "docs/one", "{}", "--file", missing), name).toBe(2);
  }
  for (const file of ["-", missing]) expect(await signedOut("batch", "slug", file)).toBe(3);
  expect(stdin).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});
