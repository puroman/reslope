import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

type Call = { method: string; url: string; path: string; cookie: string | null; share: string | null; auth: string | null };
type Intercept = (call: Call) => Response | undefined | void;
/** Runs one command, signed out unless the test signs in. `calls` are the requests as they leave. */
async function cli(server: { url: string }, args: string[], { stdin = "", intercept, stored }: { stdin?: string; intercept?: Intercept; /** The server is the one of the stored sign-in. */ stored?: true } = {}) {
  const out: string[] = [], err: string[] = [], calls: Call[] = [];
  const send = (async (input: string, init: RequestInit) => {
    const headers = new Headers(init.headers), call = { method: init.method!, url: input, path: new URL(input).pathname, cookie: headers.get("cookie"), share: headers.get("x-artifact-share"), auth: headers.get("authorization") };
    calls.push(call);
    return intercept?.(call) ?? fetch(input, init);
  }) as typeof fetch;
  if (stored) vi.stubEnv("RESLOPE_URL", undefined);
  else if (!process.env.RESLOPE_URL) vi.stubEnv("RESLOPE_URL", server.url);
  const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => stdin },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
  const json = args.includes("--json");
  return { code, out: out.join("\n"), err: err.join("\n"), calls, value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: json && code ? JSON.parse(err.at(-1)!).error : undefined };
}
const PASSCODE = "Tide-4711";
type Fields = Partial<Parameters<ReslopeClient["createShare"]>[1]>;
async function shared(server: FakeServer, fields: Fields = {}) {
  const token = server.token("ann@example.com"), c = new ReslopeClient({ baseUrl: server.url, token }), { slug, versionId } = await c.createPaste("<html><body>Tide</body></html>", "Tide");
  const { url } = await c.createShare(slug, { policy: "public", ...fields }), link = server.state.shares.at(-1)!;
  return { slug, token, url, link, versionId: versionId!, main: server.url + "/s/" + slug };
}
/** The same, with a passcode on the main link and on the separate one, and a file with it. */
async function locked(server: FakeServer, dir: string, fields: Fields = {}) {
  const made = await shared(server, { policy: "passcode", passcode: PASSCODE, ...fields });
  server.state.followed.set(made.slug, { audience: "passcode", comments: true, source: "manual" });
  server.state.mainLinks.set(made.slug, { passcode: PASSCODE, revision: 1 });
  return { ...made, file: put(dir, "code.txt", PASSCODE + "\r\n") };
}
const unlocks = (calls: Call[]) => calls.filter(call => call.path.endsWith("/unlock"));

it("info says what a separate link is, which version it shows and what it allows", async ({ server }) => {
  const { url, slug, link, versionId } = await shared(server, { mode: "comment" });
  const { code, value, calls } = await cli(server, ["info", url, "--json"]);
  expect({ code, value }).toMatchObject({ code: 0, value: { slug, title: "Tide", version: { id: versionId }, link: { kind: "separate", allows: "comment", signInFirst: true } } });
  expect(calls.slice(1).every(call => call.share === link.token)).toBe(true);
  const plain = await cli(server, ["info", url]);
  expect(plain.out).toContain("address: separate link, you can view and comment (without a sign-in only view)");
  expect(plain.out).toContain("this version: " + versionId);
  for (const text of [plain.out, plain.err, JSON.stringify(value)]) expect(text).not.toContain(link.token);
});

it("info says what this sign-in may do through a separate link, not only what the link offers", async ({ server }) => {
  const { url, link } = await shared(server, { mode: "comment" });
  await signedIn(server.url, server.token("ben@example.com"), { email: "ben@example.com" });
  const asked = await cli(server, ["info", url, "--json"]), permissions = asked.calls.find(call => call.path.endsWith("/comments/permissions"))!;
  expect(asked.value.link).toEqual({ kind: "separate", allows: "comment", signInFirst: false });
  expect(new URL(permissions.url).searchParams.get("shareId")).toBe(link.id);
  // A sign-in that may only read.
  const readOnly: Intercept = call => { if (call.path.endsWith("/comments/permissions")) return Response.json({ canRead: true, canCreate: false }); };
  expect((await cli(server, ["info", url, "--json"], { intercept: readOnly })).value.link).toEqual({ kind: "separate", allows: "view", signInFirst: false });
  const silent: Intercept = call => { if (call.path.endsWith("/comments/permissions")) return Response.json({ error: "no" }, { status: 404 }); };
  expect((await cli(server, ["info", url], { intercept: silent })).out).toContain("the server does not say what it allows");
});

it("info says what the main link allows, for a visitor and for the owner", async ({ server }) => {
  const { main, slug, token, versionId } = await shared(server);
  server.state.sites.get(slug)!.visibility = "public";
  server.state.followed.set(slug, { audience: "public", comments: true, source: "manual" });
  expect((await cli(server, ["info", main, "--json"])).value).toMatchObject({ slug, version: { id: versionId }, link: { kind: "main", allows: "view" } });
  await signedIn(server.url, token, { email: "ann@example.com" });
  expect((await cli(server, ["info", main + "/?version=" + versionId, "--json"])).value).toMatchObject({ version: { id: versionId }, link: { kind: "main", allows: "edit" } });
  // The artifact opens, and this version does not.
  expect(await cli(server, ["info", main + "?version=ver_none", "--json"])).toMatchObject({ code: 1, error: { code: "link_unavailable" } });
  // Without an address nothing changes.
  expect((await cli(server, ["info", slug, "--json"])).value).not.toHaveProperty("link");
});

it("info says what is missing when a link does not open", async ({ server }) => {
  const { url, link, slug, main } = await shared(server, { policy: "people" });
  expect(await cli(server, ["info", url, "--json"])).toMatchObject({ code: 3, value: undefined, error: { code: "sign_in_required", next: "reslope login --base " + server.url } });
  expect(await cli(server, ["info", main, "--json"])).toMatchObject({ code: 3, error: { code: "sign_in_required" } });
  await signedIn(server.url, server.token("bo@example.com"), { email: "bo@example.com" });
  expect(await cli(server, ["info", url, "--json"])).toMatchObject({ code: 1, error: { code: "other_account", message: expect.stringContaining("--account") } });
  link.revoked = true;
  expect(await cli(server, ["info", url, "--json"])).toMatchObject({ code: 1, error: { code: "link_unavailable" } });
  server.state.sites.get(slug)!.deleted = true;
  expect(await cli(server, ["info", main, "--json"])).toMatchObject({ code: 1, error: { code: "link_unavailable" } });
});

it("a link that opens is not called gone when a part of it is refused, and one that ends meanwhile is", async ({ server }) => {
  const { main, url, slug, link } = await shared(server);
  Object.assign(server.state.sites.get(slug)!, { visibility: "public", mainPolicy: "members" });
  expect(await cli(server, ["comments", "list", main, "--json"])).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringContaining("Discussion not found") } });
  const end: Intercept = ({ path }) => { if (path.endsWith("/text")) { link.revoked = true; server.state.sites.get(slug)!.visibility = "private"; } };
  expect(await cli(server, ["read", url, "--json"], { intercept: end })).toMatchObject({ code: 1, error: { code: "link_unavailable" } });
});

it("an address counts more than the share token of the environment", async ({ server }) => {
  const { main, slug } = await shared(server);
  server.state.sites.get(slug)!.visibility = "public";
  vi.stubEnv("RESLOPE_SHARE_TOKEN", "another");
  const { code, calls } = await cli(server, ["info", main]);
  expect({ code, shares: calls.map(call => call.share) }).toEqual({ code: 0, shares: calls.map(() => null) });
  expect(await cli(server, ["--share-token", "another", "info", main])).toMatchObject({ code: 2, calls: [] });
});

it("a token that has ended is named before anything else", async ({ server }) => {
  const { url } = await shared(server, { policy: "login" });
  vi.stubEnv("RESLOPE_TOKEN", "ahp_not_known_here");
  expect(await cli(server, ["info", url, "--json"])).toMatchObject({ code: 3, error: { code: "token_unknown" } });
});

it("the operator token is no person that a link for people lets in", async ({ server }) => {
  const { url } = await shared(server, { policy: "people" });
  vi.stubEnv("RESLOPE_TOKEN", server.state.operatorToken);
  expect(await cli(server, ["info", url, "--json"])).toMatchObject({ code: 1, error: { code: "personal_sign_in_required" } });
});

it("sends nothing for an address of another server or of something else", async ({ server }) => {
  vi.stubEnv("RESLOPE_TOKEN", "ahp_mine");
  vi.stubEnv("RESLOPE_URL", server.url + "/shelf");
  for (const address of ["https://other.example.test/v/SECRETTOKEN", "http://user:pw@" + server.url.slice(7) + "/shelf/v/SECRETTOKEN", server.url + "/v/SECRETTOKEN", server.url + "/shelfish/v/SECRETTOKEN", server.url + "/shelf/v/..%2fSECRETTOKEN"]) {
    const { code, error, err, calls } = await cli(server, ["info", address, "--json"]);
    expect({ code, calls }, address).toEqual({ code: 2, calls: [] });
    expect(error.message).toContain("--base");
    expect(err).not.toContain("SECRETTOKEN");
  }
  for (const path of ["/c/SECRETTOKEN", "/v/SECRETTOKEN/more", "/", "/s/"]) expect(await cli(server, ["read", server.url + "/shelf" + path])).toMatchObject({ code: 2, calls: [], err: expect.not.stringContaining("SECRETTOKEN") });
});

it("finds the slug and the token below a base path", async () => {
  const seen: string[] = [];
  vi.stubEnv("RESLOPE_URL", "https://books.example.test/shelf");
  const intercept: Intercept = ({ path }) => { seen.push(path); return Response.json(path.includes("/shares/") ? { kind: "read", slug: "bay", mode: "view", version: { id: "ver_1" } } : { slug: "bay", text: "Tide", url: "/s/bay" }); };
  expect(await cli({ url: "" }, ["read", "https://books.example.test/shelf/v/tok_1"], { intercept })).toMatchObject({ code: 0, out: "Tide" });
  expect(await cli({ url: "" }, ["read", "https://BOOKS.example.test/shelf/s/bay"], { intercept })).toMatchObject({ code: 0, out: "Tide" });
  expect(seen).toEqual(["/shelf/api/v1/shares/tok_1", "/shelf/api/v1/artifacts/bay/text", "/shelf/api/v1/artifacts/bay/text"]);
});

it("takes the version of the address, and refuses two different ones", async ({ server }) => {
  const { main, slug, token, versionId } = await shared(server);
  await signedIn(server.url, token, { email: "ann@example.com" });
  server.state.sites.get(slug)!.versions.push({ ...server.state.sites.get(slug)!.versions[0], id: "ver_new" });
  expect((await cli(server, ["info", `${main}?version=${versionId}`, "--json"])).value.version.id).toBe(versionId);
  expect(await cli(server, ["info", `${main}?version=${versionId}`, "--version-id", "ver_new"])).toMatchObject({ code: 2, calls: [] });
  expect(await cli(server, ["pull", `${main}?version=${versionId}`])).toMatchObject({ code: 2, calls: [], err: expect.stringContaining("?version=") });
});

it("a pinned link shows only its version", async ({ server, dir }) => {
  const { url, slug, versionId, file } = await locked(server, dir), { link } = { link: server.state.shares[0] };
  link.versionId = versionId;
  server.state.sites.get(slug)!.versions.push({ ...server.state.sites.get(slug)!.versions[0], id: "ver_new" });
  expect((await cli(server, ["info", url, "--passcode-file", file, "--json"])).value).toMatchObject({ version: { id: versionId }, link: { kind: "separate" } });
  expect(await cli(server, ["info", url + "?version=ver_new", "--passcode-file", file, "--json"])).toMatchObject({ code: 1, error: { code: "link_unavailable" } });
});

it("reads through the passcode of the main link and of a separate one, with one unlock", async ({ server, dir }) => {
  const { main, url, slug, link, file } = await locked(server, dir);
  for (const [args, share] of [[[slug], undefined], [[main], undefined], [[url], link.token], [["--share-token", link.token, slug], link.token]] as const) {
    server.state.guesses = 0;
    const { code, out, err, calls } = await cli(server, ["read", ...args, "--passcode-file", file]);
    expect({ code, out, err }, args.join(" ")).toEqual({ code: 0, out: "Tide", err: "" });
    expect([server.state.guesses, unlocks(calls).length]).toEqual([1, 1]);
    expect(calls.at(-1)).toMatchObject({ path: `/api/v1/artifacts/${slug}/text`, share: share ?? null, cookie: expect.stringMatching(share ? /^ah_pass_/ : /^ah_main_/) });
  }
  expect((await cli(server, ["read", slug, "--passcode-file", "-"], { stdin: PASSCODE })).out).toBe("Tide");
});

it("a picture from a comment is saved through a passcode, with the main link and a separate one", async ({ server, dir }) => {
  const { slug, main, url, link, file, token } = await locked(server, dir, { mode: "comment" }), png = new Uint8Array([...Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), 1, 2]), picture = put(dir, "a.png", png);
  await signedIn(server.url, token, { email: "ann@example.com" });
  const write = async (...more: string[]) => (await cli(server, ["comments", "add", slug, "Look", "--image", picture, ...more, "--json"])).value.threadId as string;
  const threads = [[main, await write()], [url, await write("--share-token=" + link.token)]];
  await cli(server, ["logout"]);
  for (const [i, [address, thread]] of threads.entries()) {
    const out = join(dir, i + ".png"), { code, err, calls } = await cli(server, ["comments", "image", "--passcode-file", file, "--out", out, "--", address, thread]);
    expect(code, err).toBe(0);
    expect(unlocks(calls)).toHaveLength(1);
    expect(calls.every(call => call.auth === null)).toBe(true);
    expect(new Uint8Array(readFileSync(out))).toEqual(png);
  }
});

it("every command that only reads one artifact takes a passcode and an address, and no other does", async ({ server, dir }) => {
  const { url, slug, file } = await locked(server, dir, { mode: "comment" });
  server.state.guessesLeft = 100;
  for (const args of [["info"], ["read"], ["outline"], ["export", "-o", join(dir, "a.zip")], ["pull"], ["open", "--print"], ["versions", "list"], ["versions", "wait", "--timeout", "1"], ["likes"], ["activity"], ["comments", "list"], ["comments", "summary"], ["comments", "handoff"]]) {
    const target = args[0] === "pull" ? [url, join(dir, "copy")] : [url], { code, err, out, calls } = await cli(server, [...args, "--passcode-file", file, "--", ...target]);
    // Nothing new within a second is the exit code 1 with the code timeout.
    expect(code, args.join(" ") + err).toBe(args[1] === "wait" ? 1 : 0);
    expect(unlocks(calls)).toHaveLength(1);
    expect(calls.filter(call => /passcode.?file|code\.txt/i.test(call.url))).toEqual([]);
    for (const secret of [PASSCODE, server.state.shares[0].token]) expect(out + err).not.toContain(secret);
  }
  expect(existsSync(join(dir, "copy", "index.html"))).toBe(true);
  expect(readFileSync(join(dir, "copy", ".reslope.json"), "utf8")).not.toContain(server.state.shares[0].token);
  for (const args of [["set", slug, "--title", "Wind"], ["delete", slug], ["tags", slug], ["comments", "add", slug, "Blue"], ["fork", slug]]) expect(await cli(server, [...args, "--passcode-file", file])).toMatchObject({ code: 2, calls: [] });
  for (const args of [["set", url, "--title", "Wind"], ["delete", url, "--yes"], ["fork", url]]) expect(await cli(server, args)).toMatchObject({ code: 2, calls: [], err: expect.not.stringContaining(server.state.shares[0].token) });
});

it("updates a linked folder and compares it through a passcode", async ({ server, dir }) => {
  const { main, slug, file } = await locked(server, dir), folder = join(dir, "copy");
  expect(await cli(server, ["pull", main, folder, "--passcode-file", file])).toMatchObject({ code: 0 });
  server.state.sites.get(slug)!.versions.push({ ...server.state.sites.get(slug)!.versions[0], id: "ver_new", files: { "index.html": Buffer.from("<p>Wind</p>") } });
  const status = await cli(server, ["status", folder, "--passcode-file", file, "--json"]);
  expect(status.value).toMatchObject({ state: "newer-on-server" });
  expect(unlocks(status.calls)).toHaveLength(1);
  expect(await cli(server, ["pull", folder, "--passcode-file", file])).toMatchObject({ code: 0 });
  expect(readFileSync(join(folder, "index.html"), "utf8")).toBe("<p>Wind</p>");
  expect(await cli(server, ["status", folder, "--json"])).toMatchObject({ code: 1, error: { code: "passcode_required" } });
});

it("an address never updates a folder that is linked already, which could belong to another server", async ({ server, dir }) => {
  const { url, slug } = await shared(server);
  put(dir, join(slug, ".reslope.json"), JSON.stringify({ base: "https://other.example.test", slug, versionId: "ver_1" }));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  const { calls } = await cli(server, ["pull", url, join(dir, slug)]);
  expect(calls.every(call => call.url.startsWith(server.url + "/"))).toBe(true);
});

it("a linked folder never moves a share token or a passcode to another server", async ({ server, dir }) => {
  const { slug, token, file, link } = await locked(server, dir), folder = join(dir, "linked"), other = "https://other.example.test";
  put(dir, "linked/.reslope.json", JSON.stringify({ base: other, slug, versionId: "ver_1" }));
  await signedIn(other, "other-token", { email: "ann@example.com" });
  await signedIn(server.url, token, { email: "ann@example.com" });
  const nothing: Intercept = () => Response.json({ error: "no" }, { status: 500 });
  // Without a secret, the folder chooses the server.
  expect((await cli(server, ["status", folder], { stored: true, intercept: nothing })).calls[0].url).toMatch(other);
  for (const args of [["status", folder], ["pull", folder], ["push", folder]]) {
    expect(await cli(server, ["--share-token", link.token, ...args], { stored: true }), args[0]).toMatchObject({ code: 2, calls: [], err: expect.stringContaining("--base " + other) });
    if (args[0] !== "push") expect(await cli(server, [...args, "--passcode-file", file], { stored: true }), args[0]).toMatchObject({ code: 2, calls: [] });
  }
  vi.stubEnv("RESLOPE_SHARE_TOKEN", link.token);
  expect(await cli(server, ["status", folder], { stored: true })).toMatchObject({ code: 2, calls: [] });
});

it("an address in the place of a folder or in an option is refused and not repeated", async ({ server }) => {
  const { url, link } = await shared(server);
  for (const args of [["status", url], ["push", url], ["uploads", "handoff", "a.zip", "--update", url], ["lifecycle", "set", "one", "superseded", "--replacement", url]]) for (const json of [[], ["--json"]]) {
    const { code, out, err, calls } = await cli(server, [...args, ...json]);
    expect({ code, calls }, args.join(" ") + err).toEqual({ code: 2, calls: [] });
    expect(err).toContain("no address");
    expect(out + err).not.toContain(link.token);
  }
});

it("names the option when a link needs a passcode", async ({ server, dir }) => {
  const { main, url, slug, link } = await locked(server, dir);
  for (const args of [[slug], [main], [url], ["--share-token", link.token, slug]]) {
    const { code, error, calls } = await cli(server, ["read", ...args, "--json"]);
    expect({ code, error }).toEqual({ code: 1, error: { code: "passcode_required", message: expect.stringContaining("--passcode-file") } });
    expect(unlocks(calls)).toEqual([]);
  }
});

it("sends a wrong passcode once and repeats it nowhere", async ({ server, dir }) => {
  const { main, url } = await locked(server, dir), file = put(dir, "wrong.txt", "WRONG-ONE");
  for (const address of [main, url]) {
    const { code, error, err, calls } = await cli(server, ["info", address, "--passcode-file", file, "--json"]);
    expect({ code, error }).toMatchObject({ code: 1, error: { code: "wrong_passcode" } });
    expect(unlocks(calls)).toHaveLength(1);
    expect(calls.at(-1)!.path).toMatch(/\/unlock$/);
    expect(err).not.toContain("WRONG-ONE");
  }
});

it("says how long to wait when too many were tried, and a lost answer is not repeated", async ({ server, dir }) => {
  const { main, file } = await locked(server, dir);
  server.state.guessesLeft = 0;
  expect(await cli(server, ["read", main, "--passcode-file", file, "--json"])).toMatchObject({ code: 1, error: { code: "rate_limited", message: expect.stringContaining("Wait 60 seconds") } });
  const slow: Intercept = ({ path }) => path.endsWith("/unlock") ? Response.json({ error: "slow" }, { status: 429, headers: { "retry-after": "90" } }) : undefined;
  expect((await cli(server, ["read", main, "--passcode-file", file, "--json"], { intercept: slow })).error.message).toContain("Wait 90 seconds");
  const lost: Intercept = ({ path }) => { if (path.endsWith("/unlock")) throw new TypeError("lost " + PASSCODE); };
  const { code, err, calls } = await cli(server, ["read", main, "--passcode-file", file], { intercept: lost });
  expect({ code, sent: unlocks(calls).length }).toEqual({ code: 1, sent: 1 });
  expect(err).not.toContain(PASSCODE);
});

it("a passcode that is replaced between unlock and read is not tried again", async ({ server, dir }) => {
  const { main, url, slug, link, file } = await locked(server, dir);
  const replace: Intercept = ({ path, cookie }) => { if (cookie && !path.endsWith("/unlock")) { link.passcode = "NEW-ONE"; server.state.mainLinks.get(slug)!.passcode = "NEW-ONE"; } };
  for (const address of [main, url]) {
    link.passcode = server.state.mainLinks.get(slug)!.passcode = PASSCODE;
    const { code, error, calls } = await cli(server, ["read", address, "--passcode-file", file, "--json"], { intercept: replace });
    expect({ code, error }).toMatchObject({ code: 1, error: { code: "passcode_required", message: expect.stringContaining("replaced or stopped") } });
    expect(unlocks(calls)).toHaveLength(1);
  }
});

it("reads normally where no passcode is needed, and says so", async ({ server, dir }) => {
  const { url, slug, main } = await shared(server), file = put(dir, "code.txt", PASSCODE);
  server.state.sites.get(slug)!.visibility = "public";
  for (const address of [main, url]) expect(await cli(server, ["read", address, "--passcode-file", file])).toMatchObject({ code: 0, out: "Tide", err: expect.stringContaining("was not used") });
  const { value, err } = await cli(server, ["info", url, "--passcode-file", file, "--json"]);
  expect(value.slug).toBe(slug);
  expect(err).toContain("was not used");
});

it("refuses a file that holds no passcode before it sends anything", async ({ server, dir }) => {
  const { main, url } = await locked(server, dir);
  for (const file of [join(dir, "nowhere"), dir, put(dir, "empty", " \n"), put(dir, "two", "one\ntwo"), put(dir, "long", "x".repeat(100_000))])
    for (const address of [main, url]) expect(await cli(server, ["read", address, "--passcode-file", file, "--json"]), file).toMatchObject({ code: 2, calls: [], error: { code: "usage", message: expect.not.stringContaining(dir) } });
  // The passcode itself in place of the file is not repeated, nor one that is joined to an option that does not exist.
  for (const args of [["--passcode-file", PASSCODE], ["--passcode=" + PASSCODE], ["--passcode", PASSCODE]]) for (const json of [[], ["--json"]])
    expect(await cli(server, ["read", main, ...args, ...json])).toMatchObject({ code: 2, calls: [], err: expect.not.stringContaining(PASSCODE) });
});

it("hides the token, the passcode and the proof when the server repeats them", async ({ server, dir }) => {
  const { url, slug, link, file } = await locked(server, dir), proof = { value: "" };
  server.state.sites.get(slug)!.title = `\u001b[31mTide ${link.token}`;
  const good = await cli(server, ["info", url, "--passcode-file", file]);
  expect(good.out).toContain("Tide [redacted]");
  expect(good.out).not.toContain("\u001b");
  const echo: Intercept = ({ path, cookie }) => {
    if (!path.endsWith("/text")) return;
    proof.value = cookie!.split("=")[1];
    return Response.json({ error: `no: ${link.token} ${PASSCODE} ${PASSCODE.toUpperCase()} ${cookie}` }, { status: 500 });
  };
  for (const json of [[], ["--json"]]) {
    const { code, err } = await cli(server, ["read", url, "--passcode-file", file, ...json], { intercept: echo });
    expect(code).toBe(1);
    for (const secret of [link.token, PASSCODE, PASSCODE.toUpperCase(), proof.value]) expect(err).not.toContain(secret);
  }
});

it("a redirect takes neither the proof nor the token to another host, nor the proof to another artifact", async ({ server, dir }) => {
  const { url, slug, file } = await locked(server, dir), to = (location: string): Intercept => ({ path }) => path === `/api/v1/artifacts/${slug}/text` ? new Response(null, { status: 307, headers: { location } }) : undefined;
  const away = await cli(server, ["read", url, "--passcode-file", file], { intercept: to("https://other.example.test/x") });
  expect(away.code).toBe(1);
  expect(away.calls.every(call => call.url.startsWith(server.url + "/"))).toBe(true);
  const { calls } = await cli(server, ["read", url, "--passcode-file", file], { intercept: to("/api/v1/artifacts/other/text") });
  expect(calls.find(call => call.path.includes("/other/"))).toMatchObject({ cookie: null });
});

it("a redirect to another artifact leaves the token of the link behind, also when the call is repeated", async ({ server }) => {
  const { url, slug, link } = await shared(server);
  const through = async (location: string) => (await cli(server, ["read", url], { intercept: ({ path }) => path === `/api/v1/artifacts/${slug}/text` ? new Response(null, { status: 307, headers: { location } })
    : path.startsWith("/moved") || path.includes("/other/") ? new Response("busy", { status: 503 }) : undefined })).calls.filter(call => !call.path.includes("/shares/")).map(call => call.share);
  expect(await through("/api/v1/artifacts/other/text")).toEqual([link.token, null, link.token, null, link.token, null, link.token, null]);
  expect(new Set(await through("/moved"))).toEqual(new Set([link.token]));
});

it("content that holds the token of the link does not print it, however the call names the link", async ({ server }) => {
  const { slug, link } = await shared(server), echo: Intercept = ({ path }) => path.endsWith("/text") ? Response.json({ slug, text: "Tide " + link.token, url: "/s/" + slug, versionId: "ver_1", chars: 4 }) : undefined;
  const flag = await cli(server, ["--share-token", link.token, "read", slug], { intercept: echo });
  vi.stubEnv("RESLOPE_SHARE_TOKEN", link.token);
  for (const { code, out, err } of [flag, await cli(server, ["read", slug], { intercept: echo }), await cli(server, ["read", slug, "--json"], { intercept: echo })]) {
    expect({ code, out }).toEqual({ code: 0, out: expect.stringContaining("Tide [redacted]") });
    expect(out + err).not.toContain(link.token);
  }
});

it("a follow-up command says what it needs, without the secrets", async ({ server, dir }) => {
  const { url, link, file, slug } = await locked(server, dir);
  const more: Intercept = ({ path }) => path.endsWith("/text") ? Response.json({ slug, text: "Ti", url: "/s/" + slug, next: "p2", versionId: "ver_1", chars: 4 }) : undefined;
  const { err } = await cli(server, ["read", url, "--passcode-file", file], { intercept: more });
  expect(err).toContain("continue: reslope --base=");
  expect(err).toContain("set RESLOPE_SHARE_TOKEN");
  expect(err).toContain("add --passcode-file");
  const wait = await cli(server, ["versions", "wait", url, "--timeout", "1", "--passcode-file", file, "--json"]);
  expect(wait.error).toMatchObject({ code: "timeout", next: expect.stringContaining(slug), message: expect.stringContaining("RESLOPE_SHARE_TOKEN") });
  expect(err + wait.err).not.toContain(link.token);
});

it("an old server without these routes gets a clear error", async ({ server, dir }) => {
  const { url, slug } = await shared(server), file = put(dir, "code.txt", PASSCODE);
  const old: Intercept = ({ path }) => /\/shares\/|\/unlock$/.test(path) ? Response.json({ error: "not found" }, { status: 404, headers: { "Reslope-Api-Version": "1" } }) : undefined;
  expect(await cli(server, ["info", url, "--json"], { intercept: old })).toMatchObject({ code: 1, error: { code: "not_supported", message: expect.stringContaining("RESLOPE_SHARE_TOKEN") } });
  server.state.sites.get(slug)!.visibility = "public";
  expect(await cli(server, ["read", slug, "--passcode-file", file], { intercept: old })).toMatchObject({ code: 0, out: "Tide", err: expect.stringContaining("was not used") });
  // Before 0.3 the answer names no version of the API. Other calls are then sent to the older address; the passcode is not.
  const older: Intercept = ({ path }) => path.endsWith("/unlock") ? Response.json({ error: "not found" }, { status: 404 }) : undefined;
  const { code, calls } = await cli(server, ["read", slug, "--passcode-file", file], { intercept: older });
  expect({ code, sent: unlocks(calls).length }).toEqual({ code: 0, sent: 1 });
});

it("the passcode does not follow a redirect, and its proof goes only to the artifact", async ({ server, dir }) => {
  const { slug, file } = await locked(server, dir);
  const moved: Intercept = ({ path, url }) => path.endsWith("/unlock") ? new Response(null, { status: 307, headers: { location: url.replace(slug, "other") } }) : undefined;
  const { code, calls } = await cli(server, ["read", slug, "--passcode-file", file], { intercept: moved });
  expect({ code, sent: calls.length }).toEqual({ code: 1, sent: 1 });
  // The path of the server itself looks like the one of the artifact.
  const sent: [string, string | null][] = [], c = new ReslopeClient({ baseUrl: "https://host.example.test/team/s/doc", fetch: (async (url: string, init: RequestInit) => {
    sent.push([new URL(url).pathname.slice("/team/s/doc".length), new Headers(init.headers).get("cookie")]);
    return Response.json({});
  }) as typeof fetch });
  c.setContext({ proof: { cookie: "ah_main_x=proof", for: ["doc"] } });
  await c.instance();
  await c.listVersions("doc");
  expect(sent).toEqual([["/api/v1/instance", null], ["/api/v1/artifacts/doc/versions", "ah_main_x=proof"]]);
});

it("refuses a token of another artifact or link, and a slug that would leave the folder", async ({ server, dir }) => {
  const { url, link, file } = await locked(server, dir), other = await shared(server);
  expect(await cli(server, ["--share-token", link.token, "read", other.slug, "--passcode-file", file])).toMatchObject({ code: 2, err: expect.stringContaining("another artifact") });
  expect(await cli(server, ["--share-token", "other", "read", url])).toMatchObject({ code: 2, calls: [] });
  const bad: Intercept = ({ path }) => path.includes("/shares/") ? Response.json({ kind: "read", slug: "../up", mode: "view" }) : undefined;
  expect((await cli(server, ["pull", url], { intercept: bad })).calls).toHaveLength(1);
});
