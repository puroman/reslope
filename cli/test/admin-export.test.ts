import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { expect, onTestFinished, vi } from "vitest";
import { keepPowers, signedIn } from "../src/accounts.js";
import { buildProgram, run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const ANN = "ann@example.com", REASON = "Prüfung für die Kundin", html = "<p>Tide</p>";
const download = (slug: string) => `GET /api/v1/admin/artifacts/${slug}/download`;
/** The private artifact of somebody else. */
async function private_(server: FakeServer) {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token("bob@example.com") }).createPaste(html, "Tide");
  return { slug, id: server.state.sites.get(slug)!.versions[0].id, page: server.state.sites.get(slug)! };
}
/** Runs `reslope admin artifacts export` with the operator token. */
const operator = (server: FakeServer, options?: Parameters<typeof administrator>[1]) => {
  const admin = administrator(server, options);
  return (slug: string, ...args: string[]) => admin("artifacts", "export", slug, "--reason", REASON, ...args);
};
/** A terminal of Ann, who administers the server and is signed in here with these extra powers. */
async function ann(server: FakeServer, scopes: string[] | undefined, baseUrl = server.url, send: typeof fetch = fetch) {
  server.state.administrators.add(ANN);
  server.state.loginEmail = ANN;
  const token = server.token(ANN), person = { id: "account_" + ANN, email: ANN }, name = await signedIn(baseUrl, token, person), power = scopes && server.state.empowered(scopes, ANN);
  if (power) {
    const { connections } = JSON.parse(readFileSync(join(process.env.RESLOPE_CONFIG_DIR!, "connections.json"), "utf8"));
    await keepPowers(connections.at(-1).id, { baseUrl, token, userId: person.id }, { token: power, scopes: scopes!, expiresAt: Date.now() + 86_400_000 });
  }
  const cli = async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "", openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {}, fetch: send }));
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err: err.join("\n"), error: code ? JSON.parse(err.at(-1)!).error : undefined };
  };
  return { cli, token, power, name };
}
const inside = async <T>(dir: string, work: () => Promise<T>) => {
  const start = process.cwd();
  process.chdir(dir);
  try { return await work(); } finally { process.chdir(start); }
};

it("saves somebody else's private artifact into a new private file, and says who sees what", async ({ dir, server }) => {
  const { slug, id } = await private_(server), out = join(dir, "found.zip"), run = operator(server);
  const { code, value, err } = await run(slug, "--out", out, "--json");
  expect({ code, err }).toEqual({ code: 0, err: "" });
  const bytes = readFileSync(out);
  expect(value).toEqual({ slug, versionId: id, file: out, bytes: bytes.length, originalName: `${slug}-${id}.zip`, recorded: true, effects: [expect.stringMatching(/owner sees both, but not who it was/)] });
  expect(Object.keys(unzipSync(bytes))).toEqual(["index.html"]);
  expect(statSync(out).mode & 0o777).toBe(0o600);
  expect(server.state.reasons).toEqual([[download(slug), REASON]]);
  expect(server.state.adminLog).toMatchObject([{ action: "site.download", targetId: "site_" + slug, reason: REASON }]);
  const again = await run(slug, "-o", join(dir, "again.zip"));
  expect(again.out).toMatch(/again\.zip \(1KB\), version ver_\S+\nThe server recorded the download with your reason\./);
});

it("names the file after the slug, with only the ending from the server, and takes an earlier version", async ({ dir, server }) => {
  const { slug, id, page } = await private_(server), run = operator(server);
  page.versions.push({ ...page.versions[0], id: "ver_new", archive: { name: "../../" + nasty + ".tar.gz", bytes: Buffer.from("tar") } });
  await inside(dir, async () => {
    // A folder of this name is no file of this name.
    mkdirSync(slug);
    const { value } = await run(slug, "--json");
    expect(value).toMatchObject({ file: slug + ".tar.gz", versionId: "ver_new", bytes: 3 });
    expect(readFileSync(slug + ".tar.gz", "utf8")).toBe("tar");
    // The ending is not known before the download, so any is in the way.
    server.state.requests = [];
    expect(await run(slug, "--version-id", id, "--json")).toMatchObject({ code: 2, error: { message: `${slug}.tar.gz exists already. Name a new file.` } });
    expect(server.state.requests).toEqual([]);
    expect((await run(slug, "--version-id", id, "-o", "old.zip", "--json")).value).toMatchObject({ file: "old.zip", versionId: id });
    const odd = await run(slug, "-o", nasty.replace("\n", "") + ".zip");
    expect(odd.out).not.toMatch(controls);
  });
});

it("checks the file and the reason before it asks the server anything", async ({ dir, server }) => {
  const { slug } = await private_(server), run = operator(server), admin = administrator(server), old = put(dir, "old.zip", "before"), odd = join(dir, "x.zip");
  server.state.requests = [];
  for (const out of [old, "-", " ", "", join(dir, "nowhere/x.zip"), dir]) expect(await run(slug, "--out=" + out, "--json"), out).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  for (const reason of [[], ["--reason", " "], ["--reason", "x".repeat(501)]]) expect((await admin("artifacts", "export", slug, ...reason, "--out", odd)).code).toBe(2);
  vi.stubEnv("RESLOPE_REASON", REASON);
  expect((await admin("artifacts", "export", slug, "--out", odd)).code).toBe(2);
  for (const name of ["..", " ", "."]) expect((await run(name, "--out", odd)).code, name).toBe(2);
  expect(server.state.requests).toEqual([]);
  expect(readFileSync(old, "utf8")).toBe("before");
  expect(existsSync(odd)).toBe(false);
});

it("sends no reason to a server without the feature, whatever the sign-in", async ({ dir, server }) => {
  const { slug } = await private_(server);
  server.state.features = server.state.features.filter(name => name !== "admin-download");
  const { cli } = await ann(server, ["admin"]), args = ["admin", "artifacts", "export", slug, "--reason", REASON, "--out", join(dir, "x.zip")];
  server.state.requests = [];
  const { code, error } = await cli(...args);
  expect({ code, error }).toEqual({ code: 1, error: { code: "not_supported", message: expect.stringContaining("too old") } });
  expect(server.state.requests).toEqual([{ method: "GET", path: "/api/v1/instance", auth: null }]);
  expect(await operator(server)(slug, "--out", join(dir, "x.zip"), "--json")).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(server.state.reasons).toEqual([]);
});

it("asks for both scopes with --allow admin where the server knows them, and keeps them when it asks again", async ({ dir, server }) => {
  const { slug } = await private_(server), { cli } = await ann(server, undefined), asked = () => [...server.state.grants.values()].at(-1)!.scopes;
  const first = await cli("login", "--allow", "admin");
  expect(first).toMatchObject({ code: 0, value: { powers: { scopes: ["admin", "artifacts"] } }, err: expect.stringContaining("This includes downloading anybody's artifact") });
  expect(asked()).toEqual(["admin", "artifacts"]);
  expect((await cli("login", "--allow", "sign-ins")).value.powers.scopes).toEqual(["admin", "sign-ins", "artifacts"]);
  expect(asked()).toEqual(["admin", "sign-ins", "artifacts"]);
  expect(await cli("admin", "artifacts", "export", slug, "--reason", REASON, "--out", join(dir, "x.zip"))).toMatchObject({ code: 0, value: { recorded: true } });
  expect(server.state.adminLog).toMatchObject([{ action: "site.download", actorUserId: "account_" + ANN }]);

  await cli("logout", "--powers");
  const other = await cli("login", "--allow", "workspaces");
  expect(other.value.powers.scopes).toEqual(["workspaces"]);
  expect(other.err).not.toContain("downloading");
  // An older server refuses a request with a word that it does not know.
  await cli("login", "--allow", "admin");
  server.state.features = server.state.features.filter(name => name !== "admin-download");
  let grants = server.state.grants.size;
  // The server would not give one of the powers again. It is named, and nothing is lost.
  const kept = await cli("login", "--allow", "admin");
  expect(kept).toMatchObject({ code: 1, error: { code: "not_supported", next: expect.stringMatching(/logout --powers$/), message: expect.stringMatching(/does not give the power artifacts with this request[^]*You have it already[^]*end your powers first/) } });
  expect(await cli("whoami")).toMatchObject({ value: { powers: { scopes: ["admin", "workspaces", "artifacts"] } } });
  expect(server.state.grants.size).toBe(grants);
  await cli("logout", "--powers");
  expect(await cli("login", "--allow", "admin,workspaces")).toMatchObject({ value: { powers: { scopes: ["admin", "workspaces"] } }, err: expect.not.stringContaining("downloading") });
  grants = server.state.grants.size;
  expect(await cli("login", "--allow", "artifacts")).toMatchObject({ code: 1, error: { code: "not_supported", message: expect.stringContaining("Nothing was asked for") } });
  expect(server.state.grants.size).toBe(grants);
});

it("asks for the power artifacts alone only by its own word, and says what it opens for whom", async ({ server }) => {
  const { cli } = await ann(server, undefined), { state } = server, asked = () => [...state.grants.values()].at(-1)?.scopes;
  // For somebody who does not ask as an administrator of the server, this server is too old, though it knows the word.
  expect(await cli("login", "--allow", "workspaces,artifacts")).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(asked()).toBeUndefined();
  state.features = [...state.features, "workspace-admin-sharing"];
  const small = await cli("login", "--allow", "workspaces");
  expect(asked()).toEqual(["workspaces"]);
  expect(small.err).not.toContain("artifacts of others");
  const both = await cli("login", "--allow", "artifacts");
  expect(asked()).toEqual(["workspaces", "artifacts"]);
  expect(both.err).toMatch(/artifacts of others in the workspaces you administer[^]*If you administer the server, it reaches every artifact on it[^]*reason/);
  expect(both.err).toMatch(/lets you download each one, with reslope admin artifacts export/);
  await cli("logout", "--powers");
  state.features = state.features.filter(name => name !== "admin-download");
  expect((await cli("login", "--allow", "artifacts")).err).not.toMatch(/download/i);
  state.features = [...state.features, "admin-download"];
  await cli("logout", "--powers");
  expect((await cli("login", "--allow", "admin")).err).toContain("This includes downloading anybody's artifact");
  expect(asked()).toEqual(["admin", "artifacts"]);
});

it("says in one sentence that only an administrator of the server downloads, and names no way around", async ({ dir, server }) => {
  const { slug } = await private_(server);
  vi.stubEnv("RESLOPE_TOKEN", server.state.empowered(["workspaces", "artifacts"], "dora@example.com"));
  const { code, value, error } = await operator(server, { token: null })(slug, "--out", join(dir, "x.zip"), "--json");
  expect({ code, value, error }).toEqual({ code: 1, value: undefined, error: { code: "role_required", message: "Only an administrator of the server can download somebody else's artifact." } });
  expect(readdirSync(dir)).not.toContain("x.zip");
});

it("a sign-in that was approved without it goes on with everything else, and is told how to get it", async ({ dir, server }) => {
  const { slug } = await private_(server), { cli, name } = await ann(server, ["admin"]), args = ["admin", "artifacts", "export", slug, "--reason", REASON, "--out", join(dir, "x.zip")];
  expect((await cli("admin", "artifacts", "list")).value.artifacts).toHaveLength(1);
  server.state.requests = [];
  const { code, error, err } = await cli(...args);
  expect({ code, error }).toMatchObject({ code: 3, error: { code: "insufficient_scope", next: `reslope --account=${name} login --allow admin`, message: expect.stringMatching(/does not include downloading anybody's artifact.*approved now does/) } });
  expect(err).not.toMatch(/--allow artifacts/);
  expect(err).not.toContain(REASON);
  expect(server.state.requests.map(({ path, auth }) => [path, auth])).toEqual([["/api/v1/instance", null]]);
  // Asking for another power does not add it in silence.
  expect((await cli("login", "--allow", "sign-ins")).value.powers.scopes).toEqual(["admin", "sign-ins"]);

  vi.stubEnv("RESLOPE_TOKEN", server.state.empowered(["admin"], ANN));
  const given = await cli(...args);
  expect(given).toMatchObject({ code: 3, error: { code: "insufficient_scope", message: expect.stringMatching(/does not include downloading[^]*login --allow admin[^]*unset it/) } });
  expect(given.error).not.toHaveProperty("next");
  expect(given.err).not.toMatch(/--allow artifacts|power artifacts/);
  vi.stubEnv("RESLOPE_TOKEN", server.token(ANN));
  expect(await cli(...args)).toMatchObject({ code: 3, error: { code: "insufficient_scope" } });
  vi.stubEnv("RESLOPE_TOKEN", server.state.empowered(["artifacts"], "eve@example.com"));
  expect(await cli(...args)).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringMatching(/^Only an administrator of the server can download/) } });
  expect(server.state.adminLog).toEqual([]);
  expect(existsSync(join(dir, "x.zip"))).toBe(false);
});

it("sends the token with the power of the chosen connection only, below the path of its server", async ({ dir, server }) => {
  const { slug } = await private_(server), sent: string[] = [], host = "https://shelf.example.test";
  const send = (async (input: string, init: RequestInit) => {
    const url = new URL(input), [, first, ...rest] = url.pathname.split("/"), headers = new Headers(init.headers);
    if (headers.has("x-management-reason")) sent.push(`${first} ${headers.get("authorization")?.slice(7)}`);
    return fetch(server.url + "/" + rest.join("/") + url.search, init);
  }) as typeof fetch;
  const a = await ann(server, ["admin", "artifacts"], host + "/a", send), b = await ann(server, undefined, host + "/b", send), args = ["admin", "artifacts", "export", slug, "--reason", REASON, "--out", join(dir, "x.zip")];
  expect(await b.cli(...args)).toMatchObject({ code: 3, error: { next: `reslope --account=${b.name} login --allow admin` } });
  expect(sent).toEqual([]);
  expect(await b.cli("--account", a.name, ...args)).toMatchObject({ code: 0 });
  expect(sent).toEqual(["a " + a.power]);
});

it("follows no redirect to another host with the token or the reason", async ({ dir, server }) => {
  const { slug } = await private_(server), seen: unknown[] = [], other = createServer((request, reply) => { seen.push(request.headers); reply.end("x"); });
  await new Promise<void>(resolve => other.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => { other.close(); });
  const location = `http://127.0.0.1:${(other.address() as AddressInfo).port}/x`;
  const run = operator(server, { intercept: (_, url) => url.pathname.endsWith("/download") ? new Response(null, { status: 307, headers: { location } }) : undefined });
  expect(await run(slug, "--out", join(dir, "x.zip"), "--json")).toMatchObject({ code: 1, value: undefined });
  expect(seen).toEqual([]);
  // Nor on the same server, because each request is recorded.
  let sent = 0;
  const same = operator(server, { intercept: (_, url) => { if (url.pathname.includes("/download")) { sent++; return new Response(null, { status: 307, headers: { location: url.pathname + "/" } }); } } });
  expect(await same(slug, "--out", join(dir, "x.zip"), "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("may have recorded") } });
  expect(sent).toBe(1);
  expect(existsSync(join(dir, "x.zip"))).toBe(false);
});

it("asks once, and says after a lost or broken answer that it may be recorded", async ({ dir, server }) => {
  const { slug, id } = await private_(server), folder = join(dir, "out"), out = join(folder, "x.zip");
  mkdirSync(folder);
  const cut = () => new Response(new ReadableStream({ start(stream) { stream.enqueue(Buffer.from("PK")); stream.error(new TypeError("terminated")); } }), { headers: { "x-artifact-version": "ver_1" } });
  const lost = (_: string, url: URL) => { if (url.pathname.endsWith("/download")) throw new TypeError("connection lost"); };
  const instead = (answer: () => Response) => ({ intercept: (_: string, url: URL) => url.pathname.endsWith("/download") ? (calls++, answer()) : undefined });
  let calls = 0;
  const cases: [string, Parameters<typeof administrator>[1]][] = [["lost", { after: lost }], ["cut off", instead(cut)], ["503", instead(() => new Response("", { status: 503 }))], ["no version", instead(() => new Response("<h1>Hello</h1>"))],
    ["another version", instead(() => new Response("PK", { headers: { "x-artifact-version": "ver_other" } }))], ["empty version", instead(() => new Response("PK", { headers: { "x-artifact-version": "" } }))],
    ["a page", instead(() => new Response("<h1>Hello</h1>", { headers: { "x-artifact-version": id, "content-type": "text/html" } }))], ["nothing", instead(() => new Response("", { headers: { "x-artifact-version": id, "content-type": "application/zip" } }))],
    ["a redirect elsewhere", instead(() => new Response(null, { status: 307, headers: { location: "https://other.example/x.zip" } }))]];
  for (const [name, options] of cases) {
    calls = 0;
    server.state.reasons = [];
    const { code, error, err } = await operator(server, options)(slug, "--version-id", id, "--out", out, "--json");
    expect({ code, error }, name).toMatchObject({ code: 1, error: { message: expect.stringMatching(/may have recorded the download/), next: `reslope --base=${server.url} admin log` } });
    expect(err, name).not.toContain(REASON);
    expect(calls + server.state.reasons.length, name).toBe(1);
    expect(readdirSync(folder), name).toEqual([]);
  }
});

it("does not ask again at the address of an older server, and needs no name from the server", async ({ dir, server }) => {
  const { slug, id } = await private_(server), asked: string[] = [];
  const answers = (answer: () => Response) => operator(server, { intercept: (_, url) => { if (url.pathname.endsWith("/download")) { asked.push(url.pathname); return answer(); } } });
  expect(await answers(() => new Response("", { status: 404 }))(slug, "--out", join(dir, "x.zip"), "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(asked).toEqual([`/api/v1/admin/artifacts/${slug}/download`]);
  await inside(dir, async () => {
    expect((await answers(() => new Response("PK", { headers: { "x-artifact-version": id } }))(slug, "--json")).value).toMatchObject({ file: slug + ".zip", originalName: null });
    // Some disks do not tell these names apart.
    writeFileSync("PAGE.TAR", "mine");
    expect(await answers(() => new Response("PK"))("page", "--json")).toMatchObject({ code: 2 });
    expect(await answers(() => new Response("PK"))(slug, "--out", "folder/", "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("names a folder") } });
  });
  expect(asked).toHaveLength(2);
});

it("says that it is recorded when the file cannot be written in the end", async ({ dir, server }) => {
  const { slug } = await private_(server), out = join(dir, "x.zip");
  const run = operator(server, { after: (_, url) => { if (url.pathname.endsWith("/download")) writeFileSync(out, "mine"); } });
  expect(await run(slug, "--out", out, "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/exists already.*\n.*has recorded the download/) } });
  expect(readFileSync(out, "utf8")).toBe("mine");
});

it("says what is missing and where to look", async ({ dir, server }) => {
  const { slug, page } = await private_(server), run = operator(server), out = join(dir, "x.zip");
  const next = (name: string) => `reslope --base=${server.url} admin artifacts list --query=${name}`;
  expect(await run("nowhere", "--out", out, "--json")).toMatchObject({ code: 1, error: { code: "not_found", next: next("nowhere"), message: expect.stringContaining("no such artifact, it is deleted") } });
  expect(await run(slug, "--version-id", "ver_none", "--out", out, "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringMatching(/no such artifact or version.*\nThe server may have recorded/) } });
  page.deleted = true;
  expect(await run(slug, "--out", out, "--json")).toMatchObject({ code: 1, error: { code: "not_found", next: next(slug) } });
  // The server records a version that is not there, but no artifact that is not.
  expect(server.state.adminLog).toMatchObject([{ action: "site.download" }]);
  expect(existsSync(out)).toBe(false);
});

it("is named only below reslope admin", async () => {
  const everyday: string[] = [];
  (function walk(command: ReturnType<typeof buildProgram>, words: string[]) {
    if (words[0] === "admin") return;
    let text = "";
    command.configureOutput({ writeOut: more => { text += more; } }).outputHelp();
    // The power says what it includes, because a person approves it there.
    if (words[0] !== "login" && /admin artifacts (export|versions|access)|management.reason|recorded reason|downloading anybody/i.test(text)) everyday.push(words.join(" "));
    if (command.options.some(option => option.long === "--reason") && !["lifecycle set", "reports create"].includes(words.join(" "))) everyday.push(words.join(" ") + " --reason");
    for (const child of command.commands) walk(child, [...words, child.name()]);
  })(buildProgram(), []);
  expect(everyday).toEqual([]);
});

it("lists the versions of somebody else's private artifact, so that one can be downloaded, with one recorded look", async ({ dir, server }) => {
  const { slug, id, page } = await private_(server), { state } = server, admin = administrator(server), versions = (...args: string[]) => admin("artifacts", "versions", slug, "--reason", REASON, ...args);
  page.versions.push({ ...page.versions[0], id: "ver_new" });
  const { code, value, err } = await versions("--json");
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(value).toEqual({ slug, currentVersionId: "ver_new", versions: [expect.objectContaining({ id: "ver_new" }), expect.objectContaining({ id })], recorded: true, effects: [expect.stringMatching(/owner sees both, but not who it was/)] });
  expect(state.reasons).toEqual([[`GET /api/v1/admin/artifacts/${slug}/versions`, REASON]]);
  expect(state.adminLog).toMatchObject([{ action: "site.versions_view", reason: REASON }]);
  expect((await admin("artifacts", "export", slug, "--reason", REASON, "--version-id", value.versions[1].id, "--out", join(dir, "old.zip"), "--json")).value).toMatchObject({ versionId: id });
  const text = (await versions()).out;
  expect(text).toMatch(new RegExp(`^ver_new\\t\\S+Z\\tweb\\tcurrent\\n${id}\\t`));
  expect(text).toMatch(/admin artifacts export --version-id=VERSION_ID --reason=REASON/);
  expect(text).not.toContain(REASON);
  // Who asked for a version that is not there learns where the IDs are.
  expect((await operator(server)(slug, "--version-id", "ver_none", "--out", join(dir, "x.zip"), "--json")).error.message).toMatch(/See its versions: \S.* admin artifacts versions --reason=REASON/);
});

it("lists no versions without the reason, the feature, the power or the role, and never by the everyday sign-in", async ({ server }) => {
  const { slug } = await private_(server), { state } = server, words = ["admin", "artifacts", "versions", slug], args = [...words, "--reason", REASON];
  const { cli } = await ann(server, ["admin", "artifacts"]);
  state.requests = [];
  expect((await cli(...words)).code).toBe(2);
  expect(state.requests).toEqual([]);
  expect(await cli(...args)).toMatchObject({ code: 0, value: { recorded: true } });
  expect(await cli("admin", "artifacts", "versions", "nowhere", "--reason", REASON)).toMatchObject({ code: 1, error: { code: "not_found", next: expect.stringContaining("admin artifacts list --query=nowhere") } });
  state.administrators.delete(ANN);
  expect(await cli(...args)).toMatchObject({ code: 1, error: { code: "role_required", message: expect.stringMatching(/^Only an administrator of the server can list the versions/) } });
  state.reasons = [];
  // Neither the power admin without artifacts nor the everyday sign-in is sent.
  for (const scopes of [["admin"], undefined]) expect(await (await ann(server, scopes)).cli(...args), String(scopes)).toMatchObject({ code: 3, value: undefined });
  state.features = state.features.filter(name => name !== "admin-versions");
  expect(await administrator(server)("artifacts", "versions", slug, "--reason", REASON, "--json")).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(state.reasons).toEqual([]);
});

it("says that a look may be recorded when the answer to it is lost or empty, and does not repeat it", async ({ server }) => {
  const { slug } = await private_(server);
  for (const reply of [() => new Response("", { status: 504 }), () => Response.json({}), () => Response.json({ versions: "none", currentVersionId: null }), () => new Response("<p>gateway</p>", { headers: { "content-type": "text/html" } })]) {
    let sent = 0;
    const { code, value, error } = await administrator(server, { intercept: (_, url) => url.pathname.endsWith("/versions") ? (sent++, reply()) : undefined })("artifacts", "versions", slug, "--reason", REASON, "--json");
    expect({ code, value, error, sent }).toMatchObject({ code: 1, value: undefined, sent: 1, error: { message: expect.stringMatching(/may have recorded this look with your reason already/), next: expect.stringMatching(/admin log$/) } });
  }
});
