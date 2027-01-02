import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { keepProof, signedIn, storedProof } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const email = "ann@example.com", html = "<p>Tide</p>";
type Hooks = { before?: (call: string, init: RequestInit) => Response | void | Promise<Response | void>; after?: (call: string, reply: Response) => Response | void; ask?: (question: string) => Promise<string> };
/** `reslope` on this computer. `before` can answer a call instead of the server, and `after` can change or lose its answer. */
function computer(server: FakeServer, { before, after, ask }: Hooks = {}) {
  vi.stubEnv("RESLOPE_URL", server.url);
  const send = (async (input: string, init: RequestInit) => {
    const call = init.method + " " + new URL(input).pathname, reply = await before?.(call, init) ?? await fetch(input, init);
    return after?.(call, reply) ?? reply;
  }) as typeof fetch;
  return async (...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => html, ask },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
    const json = args.includes("--json"), text = [...out, ...err].join("\n");
    return { code, out: out.join("\n"), err: err.join("\n"), text, value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: json && code && err.length ? JSON.parse(err.at(-1)!).error : undefined };
  };
}
const folder = () => join(process.env.RESLOPE_CONFIG_DIR!, "anonymous");
const proof = (server: FakeServer) => storedProof(server.url)!;
const calls = (server: FakeServer) => server.state.requests.map(({ method, path }) => method + " " + path);
const creations = (server: FakeServer) => calls(server).filter(call => call === "POST /api/v1/artifacts").length;
/** Publishes a page without an account. */
async function published(server: FakeServer, title = "Tide") {
  const { code, value, text } = await computer(server)("publish", "-", "--title", title, "--anonymous", "--json");
  expect(code, text).toBe(0);
  return value.slug as string;
}
const signIn = (server: FakeServer) => signedIn(server.url, server.token(email), { email });
/** The rest of the test runs on another computer. */
const elsewhere = (dir: string) => vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "elsewhere"));

it("publishes without the account of whoever is signed in, and stores the proof first", async ({ server }) => {
  await signIn(server);
  vi.stubEnv("RESLOPE_TOKEN", server.state.operatorToken);
  vi.stubEnv("RESLOPE_TENANT", "ws_design");
  server.state.settings.find(row => row.key === "anonSiteTtlDays")!.value = 7;
  const sent: Headers[] = [];
  let stored: string | null = null;
  const { code, out, err, text } = await computer(server, { before: (call, init) => {
    sent.push(new Headers(init.headers));
    if (call === "POST /api/v1/artifacts") stored = storedProof(server.url);
  } })("publish", "-", "--anonymous");
  expect(code, err).toBe(0);
  const [slug, page] = [...server.state.sites].at(-1)!;
  expect(stored).toBe("reslope_anon=" + page.owner);
  expect(sent.map(row => [row.get("authorization"), row.get("x-artifact-tenant")])).toEqual(sent.map(() => [null, null]));
  expect(server.state.uploads.size).toBe(0);
  expect(statSync(join(folder(), readdirSync(folder())[0])).mode & 0o777).toBe(0o600);
  expect(out).toContain("Only this computer can open it. Only this computer can change it, with --anonymous.");
  expect(out).toMatch(/The server deletes it after \d{4}-\d\d-\d\d/);
  expect(out).not.toContain("A change moves that date");
  expect(out).toContain("The proof that it is yours is only on this computer.");
  expect(out).toMatch(new RegExp(`Put it into an account after signing in: reslope .*claim ${slug}`));
  for (const secret of [page.owner!, "edit-" + slug, "Anonymous publish"]) expect(text).not.toContain(secret);
});

it("reports the same with --json, as one value without a secret", async ({ server }) => {
  const { value, text, err } = await computer(server)("publish", "-", "--anonymous", "--json");
  expect(value.anonymous).toEqual({ mayChange: true, expiresAt: null, proof: "only on this computer", claim: `reslope --base=${server.url} claim ${value.slug}` });
  expect(text).not.toMatch(/anon_|editToken|edit-/);
  expect(err).not.toContain("Anonymous publish");
});

it("neither stores, sends nor uses a proof without --anonymous", async ({ server }) => {
  const token = server.token(email), cli = computer(server);
  expect((await cli("publish", "-")).code).toBe(3);
  vi.stubEnv("RESLOPE_TOKEN", token);
  expect((await cli("publish", "-")).code).toBe(0);
  expect(storedProof(server.url)).toBeNull();
  await published(server);
  server.state.cookies = [];
  expect((await cli("publish", "-")).code).toBe(0);
  expect((await cli("find")).code).toBe(0);
  expect(server.state.cookies).toEqual([]);
});

it.each([
  [["find", "--account", "ann"], "leave out --account"], [["find", "--tenant", "ws_design"], "leave out --tenant"], [["whoami"], "needs an account"], [["claim"], "needs an account"],
  [["logout"], "needs an account"], [["folders", "list"], "needs an account"], [["admin", "artifacts", "list"], "needs an account"],
  [["publish", "-", "--visibility", "unlisted"], "reslope access SLUG unlisted --anonymous"], [["find", "--pinned"], "takes no filters"], [["find", "--cursor", "x"], "takes no --cursor"],
])("refuses %j with --anonymous before it sends anything", async (args, message) => {
  const send = vi.fn();
  const err: string[] = [];
  vi.stubEnv("RESLOPE_URL", "http://shelf.example.test");
  try {
    const code = await run([...args, "--anonymous"], { out: () => {}, err: line => err.push(line), stdin: async () => html }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send }));
    expect([code, err.join("\n")]).toEqual([2, expect.stringContaining(message)]);
    expect(send).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); }
});

it("uses one proof for a server, and does not let the server replace it", async ({ server }) => {
  const first = await published(server), kept = proof(server);
  await published(server, "Wind");
  expect(new Set([...server.state.sites.values()].map(page => page.owner)).size).toBe(1);
  const { code, error, value, text } = await computer(server, { after: (call, reply) => { if (call === "POST /api/v1/artifacts") reply.headers.append("set-cookie", "reslope_anon=anon_another1; Path=/"); } })("publish", "-", "--anonymous", "--json");
  expect([code, value, error.code]).toEqual([5, undefined, "other_proof"]);
  expect(error.message).toContain([...server.state.sites.keys()].at(-1)!);
  expect(text).not.toContain("anon_another1");
  expect(proof(server)).toBe(kept);
  expect((await computer(server)("info", first, "--anonymous")).code).toBe(0);
});

it("lets two first runs at once share one proof", async ({ server }) => {
  const cli = computer(server), both = await Promise.all([cli("publish", "-", "--anonymous", "--json"), cli("publish", "-", "--title", "Wind", "--anonymous", "--json")]);
  expect(both.map(({ code }) => code)).toEqual([0, 0]);
  expect(both.map(({ value }) => "reslope_anon=" + server.state.sites.get(value.slug)!.owner)).toEqual([proof(server), proof(server)]);
  expect(server.state.uploads.size).toBe(0);
});

it("publishes nothing if the proof cannot be stored, read or had", async ({ server }) => {
  mkdirSync(process.env.RESLOPE_CONFIG_DIR!, { recursive: true });
  const refused = async (message: string, hooks?: Hooks) => {
    const { code, err, text } = await computer(server, hooks)("publish", "-", "--anonymous");
    expect([code, err]).toEqual([1, expect.stringContaining(message)]);
    expect(text).not.toMatch(/anon_[a-z0-9]/);
    expect(creations(server)).toBe(0);
  };
  await refused("The server gave no proof", { after: (call, reply) => { if (call === "POST /api/v1/uploads") reply.headers.delete("set-cookie"); } });
  await refused("this version does not know", { after: (call, reply) => { if (call === "POST /api/v1/uploads") reply.headers.set("set-cookie", "reslope_anon=a b"); } });
  let blocked = false;
  await refused("could not be stored", { before: call => { if (call === "POST /api/v1/uploads" && !blocked) { blocked = true; mkdirSync(folder(), { recursive: true, mode: 0o500 }); } } });
});

it("leaves no upload on the server, and no proof here, when the first step fails", async ({ server }) => {
  mkdirSync(process.env.RESLOPE_CONFIG_DIR!, { recursive: true });
  let blocked = false;
  const full = await computer(server, { before: call => { if (call === "POST /api/v1/uploads" && !blocked) { blocked = true; mkdirSync(folder(), { recursive: true, mode: 0o500 }); } } })("publish", "-", "--anonymous");
  expect([full.code, full.err, server.state.uploads.size]).toEqual([1, expect.stringContaining("could not be stored"), 0]);
  chmodSync(folder(), 0o700);
  // An address that is not the public one: the server gives a proof, and then does not take it.
  const { code, error } = await computer(server, { before: call => call.startsWith("DELETE /api/v1/uploads/") ? Response.json({ error: "Please sign in first" }, { status: 401 }) : undefined })("publish", "-", "--anonymous", "--json");
  expect([code, error.code, error.message, storedProof(server.url), creations(server)]).toEqual([3, "account_required", expect.stringContaining("is not its public address"), null, 0]);
});

it("gets no proof to look something up, and refuses commands that need an account", async ({ server }) => {
  const cli = computer(server), looked = await cli("uploads", "operation", "key-of-mine", "--anonymous", "--json");
  expect([looked.code, looked.error.code, calls(server), storedProof(server.url)]).toEqual([1, "operation_not_found", [], null]);
  vi.stubEnv("RESLOPE_TOKEN", server.token(email));
  for (const command of [["connectors", "disconnect", "page", "sales", "--yes"], ["defaults", "show"]]) {
    const { code, err } = await cli(...command, "--anonymous");
    expect([code, err]).toEqual([2, expect.stringContaining("needs an account")]);
  }
  expect((await cli("uploads", "handoff", "site.zip", "--anonymous")).text).not.toContain("RESLOPE_TOKEN");
  expect(server.state.requests.every(({ auth }) => auth === null)).toBe(true);
});

it("takes no new proof for a damaged one", async ({ server }) => {
  await published(server);
  const file = join(folder(), readdirSync(folder())[0]);
  writeFileSync(file, "{");
  server.state.requests = [];
  const { code, err } = await computer(server)("publish", "-", "--anonymous");
  expect([code, err]).toEqual([1, expect.stringContaining(file)]);
  expect(readFileSync(file, "utf8")).toBe("{");
  expect(server.state.requests).toEqual([]);
  expect((await computer(server)("logout")).out).toContain("stays on this computer");
});

it("says that a server wants an account, and does not use the one that is signed in", async ({ server }) => {
  await signIn(server);
  server.state.settings.find(row => row.key === "createPolicy")!.value = "login";
  const { code, error } = await computer(server)("publish", "-", "--anonymous", "--json");
  expect([code, error.code, error.message]).toEqual([3, "account_required", expect.stringContaining("lets nobody publish without an account")]);
  expect(server.state.requests.every(({ auth }) => auth === null)).toBe(true);
  expect([server.state.sites.size, storedProof(server.url)]).toEqual([0, null]);
  // The same when this computer has a proof from before.
  server.state.settings.find(row => row.key === "createPolicy")!.value = "open";
  await published(server);
  server.state.settings.find(row => row.key === "createPolicy")!.value = "login";
  server.state.requests = [];
  const later = await computer(server)("publish", "-", "--title", "Wind", "--anonymous", "--json");
  expect([later.code, later.error.code, server.state.sites.size]).toEqual([3, "account_required", 1]);
  expect(server.state.requests.every(({ auth }) => auth === null)).toBe(true);
});

it("keeps the proofs of servers, schemes and base paths apart", async ({ dir: _ }) => {
  const kept = await keepProof("https://shelf.example.test/team", "__Host-reslope_anon=anon_12345678");
  expect(kept).toBe(storedProof("https://shelf.example.test/team/"));
  for (const other of ["https://shelf.example.test", "https://shelf.example.test/other", "http://shelf.example.test/team", "https://other.example.test/team"]) expect(storedProof(other)).toBeNull();
  await expect(keepProof("https://shelf.example.test", "reslope_anon=anon_12345678")).rejects.toThrow("does not know");
  expect(await keepProof("https://shelf.example.test/team", "__Host-reslope_anon=anon_87654321")).toBe(kept);
});

it.each(["https://elsewhere.example.test/api/v1/artifacts/tide", "https://shelf.example.test/other/api/v1/artifacts/tide", "http://shelf.example.test/team/api/v1/artifacts/tide"])("does not send the proof on to %s", async location => {
  const sent: [string, string | null][] = [], cookie = "__Host-reslope_anon=anon_12345678";
  const client = new ReslopeClient({ baseUrl: "https://shelf.example.test/team", sleep: async () => {}, fetch: async (url, init) => {
    sent.push([String(url), new Headers(init?.headers).get("cookie")]);
    return sent.length === 1 ? new Response(null, { status: 307, headers: { location } }) : Response.json({});
  } }).setContext({ anonymous: { cookie, keep: async given => given } });
  await client.getSite("tide").catch(() => {});
  expect(sent[0][1]).toBe(cookie);
  expect(sent.slice(1).filter(([, sent]) => sent !== null)).toEqual([]);
});

it("changes and deletes what was published here, and nothing else", async ({ server, dir }) => {
  const slug = await published(server), cli = computer(server), page = server.state.sites.get(slug)!, file = put(dir, "new.html", "<p>Wind</p>");
  expect((await cli("info", slug, "--anonymous")).code).toBe(0);
  expect((await cli("edit", slug, file, "--file", Object.keys(page.versions[0].files)[0], "--anonymous", "--expected-version", page.versions.at(-1)!.id)).code).toBe(0);
  const updated = await cli("update", slug, file, "--anonymous", "--expected-version", page.versions.at(-1)!.id);
  expect([updated.code, page.versions.length]).toEqual([0, 3]);
  const { slug: theirs } = await new ReslopeClient({ baseUrl: server.url, token: server.token("bob@example.com") }).createPaste(html, "Theirs");
  const refused = await cli("info", theirs, "--anonymous", "--json");
  expect([refused.code, refused.error.message]).toEqual([1, expect.stringContaining("only use what was published from it without an account")]);
  elsewhere(dir);
  const other = await cli("info", slug, "--anonymous", "--json");
  expect([other.code, other.error.message]).toEqual([1, expect.stringContaining("Nothing was published without an account from this computer")]);
  vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
  expect((await cli("delete", slug, "--yes", "--anonymous")).code).toBe(0);
  expect(page.deleted).toBe(true);
});

it("finds what was published here", async ({ server, dir }) => {
  const cli = computer(server), empty = await cli("find", "--anonymous");
  expect([empty.code, empty.out, server.state.requests]).toEqual([0, expect.stringContaining("Nothing was published without an account"), []]);
  const slug = await published(server);
  await published(server, nasty);
  const { out } = await cli("find", "--anonymous");
  expect(out).toContain(slug);
  expect(out).not.toMatch(controls);
  expect((await cli("find", "--anonymous", "--limit", "1", "--json")).value).toMatchObject({ scope: "anonymous", owned: [{ slug }], total: 2 });
  expect((await cli("find", "tide", "--anonymous", "--json")).out).toContain(slug);
  server.state.listsAnonymous = false;
  const { code, error } = await cli("find", "--anonymous", "--json");
  expect([code, error]).toEqual([1, { code: "not_supported", message: expect.stringContaining(`reslope --base=${server.url} --anonymous find WORDS`), next: `reslope --base=${server.url} claim` }]);
  elsewhere(dir);
  expect((await cli("find", "tide", "--anonymous", "--json")).out).not.toContain(slug);
});

it("does not publish twice when an answer is lost", async ({ server, dir }) => {
  const file = put(dir, "page.html", html);
  let lose = true;
  const cli = computer(server, { after: call => { if (lose && call === "POST /api/v1/artifacts") throw new TypeError("connection reset"); } });
  const lost = await cli("publish", file, "--anonymous", "--json");
  expect(lost.code).not.toBe(0);
  expect(server.state.sites.size).toBe(1);
  lose = false;
  const again = await cli("publish", file, "--anonymous", "--json");
  expect([again.code, server.state.sites.size]).toEqual([0, 1]);
  expect(server.state.sites.get(again.value.slug)!.owner).toBe(proof(server).split("=")[1]);
});

it("says who can open it now, also when it only repeats a publication", async ({ server }) => {
  // The server answers with what it saved the first time.
  const cli = computer(server), slug = await published(server), page = server.state.sites.get(slug)!, first = JSON.stringify({ slug, title: "Tide", kind: "single", url: "/s/" + slug, visibility: "private", expiresAt: 1, versionId: "ver_1", replayed: true });
  page.visibility = "unlisted";
  const again = computer(server, { before: call => call === "POST /api/v1/artifacts" ? new Response(first, { status: 201, headers: { "content-type": "application/json" } }) : undefined });
  expect((await again("publish", "-", "--anonymous", "--json")).value).toMatchObject({ slug, visibility: "unlisted", anonymous: { expiresAt: null } });
  const { out } = await again("publish", "-", "--anonymous", "--operation-key", "another-copy");
  expect(out).toContain("access: unlisted");
  expect(out).toContain("Anyone with the link can open it.");
  expect(out).not.toContain("Only this computer can open it");
  expect((await cli("find", "--anonymous", "--json")).value.total).toBe(1);
  // For some kinds of access, only the newer field has the word.
  const site = { slug, title: "Tide", site: { visibility: "private", access: "passcode", expiresAt: null }, version: { id: "ver_1" } };
  const locked = computer(server, { before: call => /^GET .*\/artifacts\/[^/]+$/.test(call) ? Response.json(site) : undefined });
  expect((await locked("publish", "-", "--anonymous", "--operation-key", "one-more")).out).toContain("Its main link is for: passcode.");
});

it("hides the edit token of the server, and leaves a field of that name in shared data", async ({ server }) => {
  const slug = await published(server), document = { path: "reviews/one", data: { editToken: "example", rating: 5 }, version: 1 };
  const cli = computer(server, { before: call => call === `POST /api/v1/artifacts/${slug}/data/read` ? Response.json(document) : call.includes("/operations/") ? Response.json({ status: "completed", result: { slug, editToken: "edit-secret" } }) : undefined });
  const read = await cli("data", "get", slug, "reviews/one", "--anonymous", "--json");
  expect(read.text).toContain('"editToken"');
  const operation = await cli("uploads", "operation", "key-of-mine", "--anonymous", "--json");
  expect([operation.code, operation.text]).toEqual([0, expect.stringContaining(slug)]);
  expect(operation.text).not.toContain("edit-secret");
});

it("lists all of it unless --limit says less", async ({ server }) => {
  await published(server);
  const cli = computer(server, { before: call => call === "GET /api/v1/anonymous-feed" ? Response.json({ owned: Array.from({ length: 201 }, (_, n) => ({ slug: "page" + n, title: "Tide", kind: "single" })) }) : undefined });
  expect((await cli("find", "--anonymous", "--json")).value.owned).toHaveLength(201);
  expect((await cli("find", "--anonymous", "--limit", "200")).err).toContain("There are 201. Leave out --limit to see all");
});

it("claim lists what is waiting, and changes nothing without a slug or --all", async ({ server }) => {
  const slug = await published(server, nasty), cli = computer(server);
  await signIn(server);
  const { code, out } = await cli("claim");
  expect([code, out]).toEqual([0, expect.stringContaining(slug)]);
  expect(out).not.toMatch(controls);
  expect(out).toContain(email);
  expect((await cli("claim", "--json")).value.artifacts).toEqual([{ id: "site_" + slug, slug, title: nasty }]);
  for (const args of [["--yes"], ["--dry-run"], ["--workspace", "ws_design"]]) expect((await cli("claim", ...args)).code).toBe(2);
  expect((await cli("claim", slug, "--all", "--yes")).code).toBe(2);
  expect(server.state.adopted).toEqual([]);
});

it("claim shows the titles and the workspace, asks, and sends exactly those", async ({ server }) => {
  const [slug, wind] = [await published(server), await published(server, "Wind")], questions: string[] = [];
  await signIn(server);
  expect((await computer(server)("claim", slug)).code).toBe(2);
  expect((await computer(server)("claim", slug, "--json")).code).toBe(2);
  const dry = await computer(server)("claim", "--all", "--dry-run", "--json");
  expect(dry.value).toMatchObject({ dryRun: true, artifacts: [{ slug }, { slug: wind }], workspace: { id: "ws_design" } });
  expect(server.state.adopted).toEqual([]);
  // Another artifact that arrives after the question is not taken.
  const cli = computer(server, { ask: async question => { questions.push(question); await published(server, "Late"); return "y"; } });
  const { code, text } = await cli("claim", slug, "--workspace", "ws_sales");
  expect(code, text).toBe(0);
  expect(questions).toEqual([expect.stringMatching(/Artifacts: 1\n.*Tide[^]*"Sales" \(ws_sales\)/)]);
  expect(server.state.sites.size).toBe(3);
  expect(server.state.adopted).toEqual([{ tenantId: "ws_sales", accountId: "account_" + email, siteIds: ["site_" + slug] }]);
  expect(text).toMatch(/Tide[^]*"Sales" \(ws_sales\)[^]*stays as it is[^]*usually edit it too[^]*no date any more/);
  expect(text).not.toContain(proof(server).split("=")[1]);
  expect((await computer(server)("info", slug, "--anonymous")).code).toBe(1);
  expect((await computer(server)("info", slug)).code).toBe(0);
  const again = await computer(server)("claim", slug, "--yes", "--json");
  expect([again.code, again.value]).toEqual([0, { artifacts: [], alreadyMine: [slug], changed: false }]);
  expect(server.state.adopted).toHaveLength(1);
});

it("claim refuses what the proof is not for, and a workspace I am not in", async ({ server, dir }) => {
  const slug = await published(server);
  await signIn(server);
  const cli = computer(server), unknown = await cli("claim", slug, "nowhere", "--yes", "--json");
  expect([unknown.code, unknown.error.code, unknown.error.message]).toEqual([1, "not_found", expect.stringMatching(/Nothing was sent.*nowhere/)]);
  const place = await cli("claim", slug, "--workspace", "tenant_other", "--yes");
  expect([place.code, place.err]).toEqual([2, expect.stringMatching(/tenant_other[^]*ws_design {2}Design/)]);
  elsewhere(dir);
  await signIn(server);
  expect((await cli("claim", "--all", "--yes", "--json")).value).toEqual({ artifacts: [], alreadyMine: [], changed: false });
  expect((await cli("claim", slug, "--yes")).code).toBe(1);
  expect(server.state.adopted).toEqual([]);
});

it("claim never shows the proof, also when the server repeats it", async ({ server }) => {
  await published(server);
  const secret = proof(server).split("=")[1], asked: string[] = [];
  await published(server, "Mine: " + secret);
  await signIn(server);
  const cli = computer(server, { ask: async question => { asked.push(question); return "yes"; } });
  for (const { code, text } of [await cli("claim"), await cli("claim", "--all", "--dry-run", "--json"), await cli("claim", "--all")]) {
    expect([code, text]).toEqual([0, expect.stringContaining("Mine: [redacted]")]);
    expect(text).not.toContain(secret);
  }
  expect(asked).toEqual([expect.stringContaining("Mine: [redacted]")]);
  expect(asked[0]).not.toContain(secret);
});

it("claim does not say that something was added when nothing was", async ({ server }) => {
  const slug = await published(server);
  await signIn(server);
  const { code, out, err } = await computer(server, { before: call => { if (call === "POST /api/v1/me/adopt") server.state.takenDown.add(slug); } })("claim", slug, "--yes");
  expect([code, out, err]).toEqual([1, "", expect.stringContaining("Not added: " + slug)]);
});

it("claim names those that the server did not add", async ({ server }) => {
  const [slug, wind] = [await published(server), await published(server, "Wind")];
  await signIn(server);
  const { code, value, err } = await computer(server, { before: call => { if (call === "POST /api/v1/me/adopt") server.state.takenDown.add(wind); } })("claim", "--all", "--yes", "--json");
  expect([code, value.notAdded, value.artifacts.map((row: { slug: string }) => row.slug)]).toEqual([5, [wind], [slug]]);
  expect(err).toContain(wind);
});

it("claim finds out what happened when the answer is lost, and sends it once", async ({ server }) => {
  const slug = await published(server);
  await signIn(server);
  const lose = (call: string) => { if (call === "POST /api/v1/me/adopt") throw new TypeError("connection reset"); };
  const before = await computer(server, { before: lose })("claim", slug, "--yes", "--json");
  expect([before.code, before.error.code, before.error.next]).toEqual([1, "not_confirmed", expect.stringMatching(/claim$/)]);
  const after = await computer(server, { after: lose })("claim", slug, "--yes", "--json");
  expect([after.code, after.value.changed, after.value.workspace]).toEqual([0, true, null]);
  expect(server.state.adopted).toHaveLength(1);
});

it("claim says which ones arrived when the answer is lost and one is missing", async ({ server }) => {
  const [slug, wind] = [await published(server), await published(server, "Wind")], call = "POST /api/v1/me/adopt";
  await signIn(server);
  const { code, value, err } = await computer(server, { before: now => { if (now === call) server.state.takenDown.add(wind); }, after: now => { if (now === call) throw new TypeError("connection reset"); } })("claim", "--all", "--yes", "--json");
  expect([code, value.changed, value.notAdded, value.artifacts.map((row: { slug: string }) => row.slug)]).toEqual([5, true, [wind], [slug]]);
  expect(err).toContain("did not confirm these: " + wind);
});

it("claim says that a server is too old for it", async ({ server }) => {
  await published(server);
  await signIn(server);
  const { code, error } = await computer(server, { before: call => call === "GET /api/v1/me/adopt" ? Response.json({ error: "Not found" }, { status: 404 }) : undefined })("claim", "--json");
  expect([code, error]).toEqual([1, { code: "not_supported", message: expect.stringContaining("too old") }]);
});

it("claim needs a person who can own artifacts", async ({ server }) => {
  const slug = await published(server), cli = computer(server);
  expect((await cli("claim", slug, "--yes")).code).toBe(3);
  vi.stubEnv("RESLOPE_TOKEN", server.state.operatorToken);
  const operator = await cli("claim", slug, "--yes");
  expect([operator.code, operator.err]).toEqual([2, expect.stringContaining("reslope admin artifacts set-owner")]);
  const token = server.token("guest@example.com");
  server.state.tokens.get(token)!.guest = true;
  vi.stubEnv("RESLOPE_TOKEN", token);
  const guest = await cli("claim", slug, "--yes", "--json");
  expect([guest.code, guest.error.code]).toEqual([1, "guest"]);
  expect(server.state.adopted).toEqual([]);
});

it("logout says that the proof stays", async ({ server }) => {
  await signIn(server);
  expect((await computer(server)("logout")).out).not.toContain("without an account");
  await published(server);
  await signIn(server);
  const { value } = await computer(server)("logout", "--json");
  expect(value).toMatchObject({ signedIn: false, withoutAccount: true });
  expect(proof(server)).toMatch(/^reslope_anon=anon_/);
});

it("claim takes the slug or the ID of the workspace, and sends nothing for an unknown word", async ({ server }) => {
  const [slug, wind, late] = [await published(server), await published(server, "Wind"), await published(server, "Late")], { state } = server;
  await signIn(server);
  state.workspaces.push({ id: "ws_sales", slug: "sales", name: "Sales", disabledAt: null }, { id: "tenant_2", slug: "foreign", name: "Foreign", disabledAt: null });
  state.join(state.account(email), "ws_sales");
  const cli = computer(server), lookups = () => calls(server).filter(call => call === "GET /api/v1/tenants").length;
  for (const word of ["nowhere", "foreign"]) for (const flag of ["--yes", "--dry-run"])
    expect(await cli("claim", "--all", "--workspace", word, flag, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", next: expect.stringMatching(/ workspace list$/), message: expect.stringContaining(`ID or slug ${word}.`) } });
  expect(state.adopted).toEqual([]);
  state.requests = [];
  expect((await cli("claim", slug, "--workspace", "ws_sales", "--yes", "--json")).value).toMatchObject({ workspace: { id: "ws_sales" } });
  expect(lookups()).toBe(0);
  expect((await cli("claim", wind, "--workspace", "sales", "--yes", "--json")).value).toMatchObject({ workspace: { id: "ws_sales" } });
  expect(lookups()).toBe(1);
  // --tenant names it too, and was looked up already.
  expect((await cli("--tenant", "sales", "claim", late, "--yes", "--json")).value).toMatchObject({ workspace: { id: "ws_sales" } });
  expect(lookups()).toBe(2);
  expect(state.adopted.map(({ tenantId }) => tenantId)).toEqual(["ws_sales", "ws_sales", "ws_sales"]);
});
