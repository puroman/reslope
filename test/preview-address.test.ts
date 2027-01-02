import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { insertPublishToken } from "@/lib/db-accounts";
import { sha256hex } from "@/lib/crypto";
import { runNextPackageJob } from "@/lib/package-jobs";
import { __setAnalyticsSinkForTests } from "@/lib/product-analytics";
import type { PreviewAddress } from "@reslope/contracts/browser";
import { FRAME_MESSAGES } from "@reslope/contracts/preview-canvas";
import { routes } from "../apps/api/src/http/listener";
import { createArtifactClient } from "../packages/client/src/index";
import { bearer, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { apps, base, callback, moveTo } from "./fixtures/oauth-app";

separateAccounts();
apps();
beforeEach(() => moveTo("http://studio.example.org"));

type Headers = Record<string, string>;
const minute = 60_000;
/** The whole API, as the gateway reaches it. */
const send = async (path: string, init?: RequestInit) =>
  routes(process.env.RESLOPE_BASE_PATH ?? "", new AbortController().signal).request(path.startsWith("http") ? path : base() + path, init);
async function call(user: Member, method: string, path: string, body?: unknown) {
  const reply = await send(path, { method, headers: { ...user.headers, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(reply.status, `${method} ${path}`).toBeLessThan(300);
  return reply;
}
const pages = (name: string) => ({ mode: "folder", files: [
  { path: "index.html", content: `<!doctype html><html><head></head><body>${name} page<img src="a.png"></body></html>` },
  { path: "a.png", content: `${name} picture` }, { path: "clip.mp4", content: "0123456789" }, { path: "notes/more.html", content: `${name} notes` },
] });
async function publish(owner: Member, visibility: "private" | "team" | "public" = "private") {
  const { slug, versionId } = await (await call(owner, "POST", "/api/v1/artifacts", { title: "Survey", ...pages("First") })).json();
  if (visibility !== "private") await share(owner, slug, visibility);
  return { slug, versionId } as { slug: string; versionId: string };
}
const share = (owner: Member, slug: string, visibility: string) => call(owner, "PUT", `/api/v1/artifacts/${slug}/sharing`, { visibility });
const replace = async (owner: Member, slug: string) =>
  (await (await call(owner, "POST", `/api/v1/artifacts/${slug}/versions`, pages("Second"))).json()).versionId as string;

const ask = (slug: string, headers: Headers = {}, query = "") => send(`/api/v1/artifacts/${slug}/preview-address${query}`, { headers });
async function address(slug: string, headers: Headers = {}, query = ""): Promise<PreviewAddress> {
  const reply = await ask(slug, headers, query);
  expect(reply.status).toBe(200);
  return reply.json();
}
/** What the web view does: no cookie, no Authorization. */
const open = async (url: string, file = "") => (await send(url + file)).status;
async function ends(url: string, act: () => Promise<unknown>) {
  for (const file of ["", "a.png"]) expect(await open(url, file)).toBe(200);
  await act();
  for (const file of ["", "a.png"]) expect(await open(url, file)).toBe(404);
}

/** Signs an app in as `user`. Each call of `session` opens a new session for the same connection. */
async function appOf(user: Member) {
  const verifier = randomBytes(32).toString("base64url"), app = { client_id: "reslope-app", redirect_uri: "dev.reslope.app:/signed-in" };
  const code = (await callback(user, new URLSearchParams({ ...app, response_type: "code", scope: "openid artifacts:read session", resource: base() + "/api", state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }))).searchParams.get("code")!;
  const exchange = async (fields: Headers) => (await send("/oauth/token", { method: "POST", body: new URLSearchParams({ client_id: app.client_id, ...fields }) })).json();
  const tokens = await exchange({ grant_type: "authorization_code", redirect_uri: app.redirect_uri, code, code_verifier: verifier });
  return {
    token: tokens.access_token as string,
    renew: () => exchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }),
    async session() {
      const reply = await send("/api/v1/auth/app-session", { method: "POST", headers: bearer(tokens.access_token) });
      expect(reply.status).toBe(200);
      return { cookie: reply.headers.get("set-cookie")!.split(";")[0] };
    },
  };
}

async function tokenOf(user: Member, expiresAt?: number) {
  const secret = "ahp_" + randomBytes(32).toString("base64url"), id = sha256hex(secret);
  await insertPublishToken({ id, userId: user.id, name: "Laptop", createdAt: Date.now(), expiresAt });
  return { secret, id };
}

const seen = async (reply: Response) => ({ status: reply.status, headers: [...reply.headers], body: await reply.text() });

describe("who gets an address", () => {
  it("answers another account, nobody, an unknown artifact and a version out of reach alike", async () => {
    const [owner, other] = [await member(), await member()];
    const secret = await publish(owner), team = await publish(owner, "team");
    await replace(owner, team.slug);
    const unknown = await seen(await ask("missing", other.headers));
    expect(unknown).toMatchObject({ status: 404, body: '{"error":"site not found"}' });
    expect(new Map(unknown.headers).get("cache-control")).toBe("private, no-store");
    expect(await seen(await ask(secret.slug, other.headers))).toEqual(unknown);
    expect(await seen(await ask(secret.slug, other.headers, "?v=" + secret.versionId))).toEqual(unknown);
    expect(await seen(await ask(secret.slug))).toEqual(unknown);
    expect((await ask(team.slug, other.headers)).status).toBe(200);
    expect(await seen(await ask(team.slug, other.headers, "?v=" + team.versionId))).toEqual(unknown);
    expect(await seen(await ask(team.slug, other.headers, "?v=missing"))).toEqual(unknown);
    expect(await seen(await ask(team.slug, owner.headers, "?v=" + secret.versionId))).toEqual(unknown);
  });

  it("gives nobody an address for a public artifact, with a key and a fixed version", async () => {
    const owner = await member(), { slug, versionId } = await publish(owner, "public");
    const answer = await address(slug);
    expect(answer.versionId).toBe(versionId);
    expect(answer.url).toContain(`/api/preview/${slug}~v3.`);
    expect(await open(answer.url)).toBe(200);
    await ends(answer.url, () => share(owner, slug, "private"));
  });

  it("gives a version that is not current only to someone who may see it", async () => {
    const [owner, reader] = [await member(), await member()], { slug, versionId: first } = await publish(owner, "team");
    const second = await replace(owner, slug);
    const { url, versionId } = await address(slug, owner.headers, "?v=" + first);
    expect(versionId).toBe(first);
    expect(await (await send(url)).text()).toContain("First page");
    expect((await address(slug, reader.headers, "?v=" + second)).versionId).toBe(second);
    expect((await ask(slug, reader.headers, "?v=" + first)).status).toBe(404);
  });

  it("names what each version declares, without the settings", async () => {
    const owner = await member(), { slug, versionId: plain } = await publish(owner, "public");
    const connectors = { sales: { type: "stripe", every: "1h", requests: { all: { get: "/v1/charges", into: "sales/all" } } } };
    for (const [capabilities, uses] of [
      [{ connectors, self: {}, downloads: true, comments: {}, user: { scopes: ["email"] }, db: { rules: [{ path: "votes", write: "view" }] } },
        ["db", "user", "comments", "downloads", "artifact", "connectors"]],
      [{ artifact: {}, self: {} }, ["artifact"]],
      [{ downloads: false, comments: false, connectors: {}, room: {}, assets: {}, later: true }, []],
    ] as const) {
      const { versionId } = await (await call(owner, "POST", `/api/v1/artifacts/${slug}/versions`, { ...pages("Second"), capabilities })).json();
      const answer = await address(slug);
      expect(answer).toEqual({ artifactId: expect.any(String), url: expect.any(String), versionId, binding: expect.any(String), expiresAt: expect.any(Number), uses });
    }
    expect(await address(slug, owner.headers, "?v=" + plain)).toMatchObject({ versionId: plain, uses: [] });
    const { versionId: older } = await (await call(owner, "POST", `/api/v1/artifacts/${slug}/versions`, { ...pages("Third"), capabilities: { db: {} } })).json();
    await call(owner, "POST", `/api/v1/artifacts/${slug}/versions`, { ...pages("Fourth"), capabilities: {} });
    const { binding, uses } = await address(slug, owner.headers, "?v=" + older);
    expect(uses).toEqual(["db"]);
    expect(await address(slug, owner.headers, `?v=${older}&binding=${binding}`)).toMatchObject({ versionId: older, binding, uses });
  });

  it.each(["private", "team", "public"] as const)("after a takedown of a %s artifact answers the owner and tells nobody else that it exists", async visibility => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
    const [owner, reader] = [await member(), await member()], { slug } = await publish(owner, visibility);
    const before = visibility === "private" ? null : await address(slug, reader.headers);
    const taken = await send("/api/v1/admin/artifacts/" + slug, { method: "PATCH",
      headers: { ...bearer("operator"), "content-type": "application/json" }, body: JSON.stringify({ takenDown: true, reason: "Under review" }) });
    expect(taken.status).toBe(200);
    if (before) expect(await open(before.url)).toBe(410);

    const page = async (headers: Headers) => (await send(`/api/preview/${slug}/`, { headers })).status;
    expect(await page(owner.headers)).toBe(200);
    expect(await open((await address(slug, owner.headers)).url)).toBe(200);
    // The preview page says so to those who could open it.
    for (const [headers, status] of [[reader.headers, visibility === "private" ? 404 : 410], [{}, visibility === "public" ? 410 : 404]] as const) {
      expect(await page(headers)).toBe(status);
      expect(await seen(await ask(slug, headers))).toEqual(await seen(await ask("missing", headers)));
    }
  });

  it("refuses a token that no longer works, also for an unknown artifact", async () => {
    const owner = await member(), { slug } = await publish(owner, "public"), { secret, id } = await tokenOf(owner);
    await rbacQuery("UPDATE publish_tokens SET revoked_at=1 WHERE id=$1", [id]);
    for (const key of [secret, "ahp_unknown", "aho_unknown"]) for (const name of [slug, "missing"]) expect((await ask(name, { ...owner.headers, ...bearer(key) })).status).toBe(401);
  });

  it("gives a token what its person may read, and nothing of anybody else", async () => {
    const [owner, other] = [await member(), await member()], { slug, versionId } = await publish(owner);
    const { token } = await appOf(owner), mine = await tokenOf(owner), theirs = await tokenOf(other);
    for (const key of [token, mine.secret]) {
      const answer = await address(slug, bearer(key));
      expect(answer).toMatchObject({ versionId });
      expect(await open(answer.url)).toBe(200);
      expect(await address(slug, bearer(key), `?v=${versionId}&binding=${answer.binding}`)).toMatchObject({ versionId, binding: answer.binding });
    }
    expect(await seen(await ask(slug, bearer(theirs.secret)))).toEqual(await seen(await ask("missing", bearer(theirs.secret))));
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
    expect(await open((await address(slug, bearer("operator"))).url)).toBe(200);
  });
});

describe("what an address opens", () => {
  it("opens exactly its version and that version's files", async () => {
    const owner = await member(), { slug, versionId } = await publish(owner), other = await publish(owner);
    const second = await replace(owner, slug);
    const [old, current] = [await address(slug, owner.headers, "?v=" + versionId), await address(slug, owner.headers)];
    expect([old.versionId, current.versionId]).toEqual([versionId, second]);
    const text = async (url: string) => (await send(url)).text();
    expect(await text(old.url)).toContain("First page");
    expect(await text(old.url + "a.png")).toBe("First picture");
    expect(await text(old.url + "notes/more.html")).toContain("First notes");
    expect(await text(current.url)).toContain("Second page");
    expect(await text(current.url + "a.png")).toBe("Second picture");

    // An address with a key takes no version from its query.
    for (const name of ["v", "__artifact_version"]) {
      expect(await text(`${old.url}?${name}=${second}`)).toContain("First page");
      expect(await text(`${old.url}a.png?${name}=${second}`)).toBe("First picture");
    }
    expect(await open(old.url, "missing.png")).toBe(404);
    expect(await open(old.url.replace(slug + "~", other.slug + "~"))).toBe(404);
    expect(await open(old.url.replace(/~.*/, "/"))).toBe(404);
    const key = old.url.split("~")[1].slice(0, -1);
    expect((await ask(`${slug}~${key}`)).status).toBe(404);
    expect((await send(`/api/v1/artifacts/${slug}?view=metadata`, { headers: bearer(key) })).status).toBe(404);
  });

  it("sends the page with the headers the web viewer gets", async () => {
    const owner = await member(), { slug, versionId } = await publish(owner);
    const { url, binding } = await address(slug, owner.headers), frame = { "sec-fetch-dest": "iframe" };
    const query = `?__artifact_version=${versionId}&__artifact_data_reader=${binding}`;
    for (const file of ["", "a.png", "clip.mp4", "notes/more.html", "missing.png"]) {
      // The app gets a page for a picture in a frame, so here it is one in the page.
      const from = file === "a.png" ? { "sec-fetch-dest": "image" } : frame, [app, web] = [await send(url + file, { headers: from }), await send(`/api/preview/${slug}/${file}${query}`, { headers: { ...from, ...owner.headers } })];
      expect([app.status, [...app.headers]], file).toEqual([web.status, [...web.headers]]);
    }
    const page = await send(url);
    expect(Object.fromEntries(page.headers)).toMatchObject({
      "content-security-policy": "sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts", "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff", "cache-control": "private, no-store",
    });
    expect(await page.text()).toContain(binding);
  });

  it("lets an app's own page speak to the artifact, and leaves the page for everybody else as it was", async () => {
    const owner = await member(), { slug } = await publish(owner), first = await address(slug, owner.headers), names = Object.values(FRAME_MESSAGES);
    const [renewed, page] = [(await address(slug, owner.headers, "?binding=" + first.binding)).url, async (url: string, headers: Headers = {}) => (await send(url, { headers })).text()];
    for (const url of [first.url, first.url + "notes/more.html", renewed]) for (const name of names) expect(await page(url), url).toContain(name);
    const reader = await page(`/api/preview/${slug}/`, owner.headers), key = /<base href="([^"]+)">/.exec(reader)![1];
    for (const html of [reader, await page(key), await page(key + "notes/more.html"), await page(`/api/preview/${slug}/?__artifact_thumb=1`, owner.headers)]) {
      expect(html).toContain("<base href=");
      for (const name of names) expect(html).not.toContain(name);
    }
  });

  it("puts a linked picture into the page for a single one in the frame of an app, and nowhere else", async () => {
    const owner = await member(), { slug, versionId } = await (await call(owner, "POST", "/api/v1/artifacts", { title: "Survey", mode: "folder", files: [
      { path: "index.html", content: "<!doctype html><html><head></head><body></body></html>" }, { path: "in/a b.png", content: "picture" }, { path: "chart.svg", content: "<svg/>" }, { path: "clip.mp4", content: "0123" }, { path: "notes.txt", content: "Notes" },
    ] })).json();
    await share(owner, slug, "public");
    const { url } = await address(slug), as = async (from: string, file: string, dest?: string) => { const { status, headers, body } = await seen(await send(from + file, { headers: dest ? { "sec-fetch-dest": dest } : {} })); return { status, body, headers: headers.filter(([name]) => name !== "date") }; };
    const page = await as(url, "in/a%20b.png", "iframe");
    expect(page).toEqual(await as(url, "in/a%20b.png?__artifact_image=1"));
    expect(page.status).toBe(200);
    expect(page.body).toContain('<img src="in/a%20b.png" alt="a b.png">');
    // With a picture of its own, with a script, opened alone, or in a way that is not a link's: the file, as it was published.
    const plain = await as(url, "in/a%20b.png");
    expect(plain).toMatchObject({ status: 200, body: "picture" });
    for (const dest of ["image", "empty", "document", "object", "embed"]) expect(await as(url, "in/a%20b.png", dest), dest).toEqual(plain);
    expect(await as(url, "in/a%20b.png?__artifact_download=1", "iframe")).toEqual(await as(url, "in/a%20b.png?__artifact_download=1"));
    // One that is drawn can have scripts, which the page would not run. Any other file is as it was too.
    for (const file of ["chart.svg", "clip.mp4", "notes.txt"]) expect(await as(url, file, "iframe"), file).toEqual(await as(url, file));
    // The way is checked as for every file.
    for (const file of ["in/none.png", ".hidden.png", "in/..%2f..%2fa.png"]) expect((await as(url, file, "iframe")).body, file).not.toContain("<img");
    // The same address without the app's key, as in a browser and in an embedded artifact.
    const web = `/api/preview/${slug}/`, key = /<base href="([^"]+)">/.exec((await as(web, `?__artifact_version=${versionId}`, "iframe")).body)![1];
    for (const from of [web, key]) for (const dest of ["iframe", "frame", "document", "object", "image", "empty"]) expect(await as(from, "in/a%20b.png", dest), from + dest).toEqual({ ...await as(from, "in/a%20b.png"), status: 200, body: "picture" });
  });

  it("keeps the mount path", async () => {
    moveTo("https://studio.example.org/team");
    const owner = await member("https://studio.example.org/team"), { slug } = await publish(owner);
    const { url } = await address(slug, owner.headers);
    expect(url).toMatch(new RegExp(`^https://studio\\.example\\.org/team/api/preview/${slug}~v3\\.[\\w-]+/$`));
    expect(await (await send(url)).text()).toContain(`<base href="${new URL(url).pathname}">`);
    expect(await open(url, "a.png")).toBe(200);
  });
});

describe("a document", () => {
  const pdf = "%PDF-1.7\nSurvey", file = async (owner: Member, path: string, filename: string, content: string) =>
    (await (await call(owner, "POST", path, { mode: "file", filename, base64: btoa(content) })).json()) as { slug: string; versionId: string };
  const text = async (url: string, headers: Headers = {}) => (await send(url, { headers })).text();
  const embedded = "?__artifact_inline=1", download = "Download original";

  it("can only be downloaded if it has no viewer, also as an older version", async () => {
    const owner = await member(), { slug, versionId } = await file(owner, "/api/v1/artifacts", "Plan.docx", "PK\x03\x04 plan");
    expect((await address(slug, owner.headers)).uses).toEqual(["downloads"]);
    await file(owner, `/api/v1/artifacts/${slug}/versions`, "Plan.pdf", pdf);
    expect((await address(slug, owner.headers)).uses).toEqual([]);
    expect((await address(slug, owner.headers, "?v=" + versionId)).uses).toEqual(["downloads"]);
  });

  it("opens with its viewer, whatever its version declares", async () => {
    const owner = await member(), { slug, versionId } = await file(owner, "/api/v1/artifacts", "Plan.pdf", pdf);
    await call(owner, "POST", `/api/v1/artifacts/${slug}/edit?expected_version=${versionId}`, { capabilities: { db: {}, downloads: true } });
    expect((await address(slug, owner.headers)).uses).toEqual(["db"]);
  });

  it("embeds the PDF after renewal and behind a link, with downloads only in the browser", async () => {
    const owner = await member(), { slug } = await file(owner, "/api/v1/artifacts", "Plan.pdf", pdf), first = await address(slug, owner.headers);
    const site = await (await call(owner, "POST", "/api/v1/artifacts", { title: "Links", mode: "folder", files: [
      { path: "index.html", content: '<!doctype html><html><head></head><body><a href="plan.pdf">Plan</a></body></html>' }, { path: "plan.pdf", content: pdf }] })).json();
    const urls = [first.url, (await address(slug, owner.headers, "?binding=" + first.binding)).url, (await address(site.slug, owner.headers)).url + "plan.pdf"];
    for (const [url, web] of [[urls[0], `/api/preview/${slug}/`], [urls[1], `/api/preview/${slug}/`], [urls[2], `/api/preview/${site.slug}/plan.pdf`]]) {
      const [app, reader] = [await text(url, { "sec-fetch-dest": "document" }), await text(web, { ...owner.headers, "sec-fetch-dest": "document" })];
      expect([app.includes(embedded), app.includes(download)], url).toEqual([true, false]);
      expect([reader.includes(embedded), reader.includes(download)], web).toEqual([true, true]);
    }
  });
});

/** The steps in docs/API.md under "Keep a copy". */
describe("a copy that opens without a network", () => {
  const listed = async (slug: string, versionId: string, headers: Headers) => {
    const reply = await send(`/api/v1/artifacts/${slug}/export?manifest=1&version=${versionId}`, { headers });
    return { status: reply.status, files: (await reply.json()).files as string[] };
  };
  const encoded = (path: string) => path.split("/").map(encodeURIComponent).join("/");

  it("can be made by a person who may only view, until they lose access", async () => {
    const [owner, viewer] = [await member(), await member()], { slug } = await publish(owner, "team");
    await call(owner, "PUT", `/api/v1/artifacts/${slug}/sharing`, { viewerAccess: "view" });
    const { url, versionId } = await address(slug, viewer.headers), { files } = await listed(slug, versionId, viewer.headers);
    expect(files).toEqual(["a.png", "clip.mp4", "index.html", "notes/more.html"]);
    for (const file of ["", ...files]) expect(await open(url, encoded(file)), file).toBe(200);
    const page = await send(url + "index.html"), html = await page.text();
    expect(html, "the app puts its own path here").toContain(new URL(url).pathname);
    expect(html).not.toContain(url);
    for (const name of ["content-type", "content-security-policy", "access-control-allow-origin", "x-content-type-options", "referrer-policy"]) expect(page.headers.get(name), name).toBeTruthy();
    await share(owner, slug, "private");
    expect((await ask(slug, viewer.headers)).status).toBe(404);
    expect((await listed(slug, versionId, viewer.headers)).status).toBe(404);
  });

  it("leaves out the files of a package that no page can show", async () => {
    const owner = await member(), { versionId } = await (await call(owner, "POST", "/api/v1/uploads", { package: { source: "folder" } })).json(), upload = `/api/v1/uploads/${versionId}`;
    const answers = { "css/a b.css": 200, "index.html": 200, "notes.docx": 415, "secret.env": 415 };
    for (const name of Object.keys(answers)) await send(`${upload}/files/${encoded(name)}`, { method: "PUT", headers: owner.headers, body: name });
    await call(owner, "POST", upload + "/commit?async=1", {});
    await runNextPackageJob();
    const { slug } = (await (await send(upload, { headers: owner.headers })).json()).result, { url } = await address(slug, owner.headers);
    const { files } = await listed(slug, versionId, owner.headers);
    expect(Object.fromEntries(await Promise.all(files.map(async file => [file, await open(url, encoded(file))])))).toEqual(answers);
  });

  it("has the page and the PDF of a document", async () => {
    const owner = await member(), { slug } = await (await call(owner, "POST", "/api/v1/artifacts", { mode: "file", filename: "Plan.pdf", base64: btoa("%PDF-1.7\nSurvey") })).json();
    const { url, versionId } = await address(slug, owner.headers), { files } = await listed(slug, versionId, owner.headers);
    expect(files).toEqual(["index.html", "original/Plan.pdf"]);
    for (const file of ["", ...files]) expect(await open(url, encoded(file)), file).toBe(200);
    expect(await (await send(url)).text(), "the frame loads the original PDF").toContain('src="original/Plan.pdf?__artifact_inline=1"');
  });
});

describe("renewal", () => {
  it("keeps the binding and gives a new address while the old one still works", async () => {
    const owner = await member(), { slug, versionId } = await publish(owner), first = await address(slug, owner.headers);
    const next = await address(slug, owner.headers, `?v=${versionId}&binding=${first.binding}`);
    expect(next).toMatchObject({ versionId, binding: first.binding });
    expect(next.url).not.toBe(first.url);
    for (const { url } of [first, next]) expect(await open(url)).toBe(200);
    expect((await address(slug, owner.headers)).binding).not.toBe(first.binding);
  });

  it.each(["", "reader", randomUUID() + "0", "00000000-0000-1000-8000-000000000000", "%22%3E%3Cscript%3E"])("refuses the binding %j", async binding => {
    const owner = await member(), { slug } = await publish(owner);
    for (const name of [slug, "missing"]) {
      const reply = await ask(name, owner.headers, "?binding=" + binding);
      expect(reply.status).toBe(400);
      expect(await reply.json()).toMatchObject({ code: "invalid_binding" });
    }
  });
});

describe("when an address ends", () => {
  it("ends when the person signs out", async () => {
    const owner = await member(), { slug } = await publish(owner), { url } = await address(slug, owner.headers);
    await ends(url, () => call(owner, "POST", "/api/v1/auth/logout"));
  });

  it("outlives a renewed token and ends with a new session of the same connection", async () => {
    const owner = await member(), { slug } = await publish(owner), app = await appOf(owner);
    const { url } = await address(slug, await app.session());
    await app.renew();
    expect(await open(url)).toBe(200);
    const fresh = await appOf(owner), second = await address(slug, await fresh.session());
    await ends(second.url, () => fresh.session());
    expect(await open(url)).toBe(200);
  });

  it("ends when the token that asked for it is revoked or renewed", async () => {
    const owner = await member(), { slug } = await publish(owner), { secret, id } = await tokenOf(owner), app = await appOf(owner);
    await ends((await address(slug, bearer(secret))).url, () => rbacQuery("UPDATE publish_tokens SET revoked_at=1 WHERE id=$1", [id]));
    await ends((await address(slug, bearer(app.token))).url, app.renew);
  });

  it("names the end of a token that is nearer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const owner = await member(), { slug } = await publish(owner), until = Date.now() + 10 * minute, { secret } = await tokenOf(owner, until);
    const { url, expiresAt } = await address(slug, bearer(secret));
    expect(expiresAt).toBe(until);
    await ends(url, async () => vi.setSystemTime(until));
  });

  it("ends when the person loses access", async () => {
    const [owner, reader] = [await member(), await member()], { slug } = await publish(owner, "team");
    const { url } = await address(slug, reader.headers);
    await ends(url, () => share(owner, slug, "private"));
  });

  it.each(["private", "public"] as const)("ends when a %s artifact is deleted", async visibility => {
    const owner = await member(), { slug } = await publish(owner, visibility), { url } = await address(slug, owner.headers);
    await ends(url, () => call(owner, "DELETE", "/api/v1/artifacts/" + slug));
  });

  it("for a public artifact does not depend on the session, as in the web viewer, but on the version being current", async () => {
    const owner = await member(), { slug, versionId } = await publish(owner, "public"), { url } = await address(slug, owner.headers);
    await ends(url, () => replace(owner, slug));
    const old = await address(slug, owner.headers, "?v=" + versionId), current = await address(slug, owner.headers);
    await ends(old.url, () => call(owner, "POST", "/api/v1/auth/logout"));
    expect(await open(current.url)).toBe(200);
  });

  it.each(["private", "public"] as const)("ends a %s address after 30 minutes, at the moment it names", async visibility => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const owner = await member(), { slug } = await publish(owner, visibility), start = Date.now();
    const { url, expiresAt } = await address(slug, owner.headers);
    expect(expiresAt).toBe(start + 30 * minute);
    vi.setSystemTime(expiresAt - 1);
    await ends(url, async () => vi.setSystemTime(expiresAt));
    expect(await open((await address(slug, owner.headers)).url)).toBe(200);
  });

  it.each(["expires_at", "absolute_expires_at"])("names the end of a session that is nearer (%s)", async column => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const owner = await member(), { slug } = await publish(owner), until = Date.now() + 10 * minute;
    // A session near its last day is not extended any more.
    await rbacQuery("UPDATE sessions SET absolute_expires_at=$1 WHERE id=$2", [column === "expires_at" ? until + 1 : until, owner.session.id]);
    await rbacQuery("UPDATE sessions SET expires_at=$1 WHERE id=$2", [column === "expires_at" ? until : until + minute, owner.session.id]);
    const { url, expiresAt } = await address(slug, owner.headers);
    expect(expiresAt).toBe(until);
    vi.setSystemTime(until - 1);
    await ends(url, async () => vi.setSystemTime(until));
  });
});

describe("the client", () => {
  const client = (fetch: (url: string, init: RequestInit) => Promise<Response>) =>
    createArtifactClient({ baseUrl: base(), fetch: ((url: URL, init: RequestInit) => fetch(url.href, init)) as typeof globalThis.fetch });

  it("gets and renews an address with the session it is given", async () => {
    const owner = await member(), { slug, versionId } = await publish(owner);
    const credential = { cookie: owner.headers.cookie, protocol: "http" as const }, inits: RequestInit[] = [];
    const app = client((url, init) => { inits.push(init); return send(url, init); });
    const first = await app.previewAddress(slug, { credential }), next = await app.previewAddress(slug, { credential, version: versionId, binding: first.binding });
    expect(next).toMatchObject({ versionId, binding: first.binding });
    expect(await open(next.url)).toBe(200);
    for (const init of inits) expect(init).toMatchObject({ credentials: "omit", redirect: "error" });
    await expect(app.previewAddress(slug, { credential, binding: "x" })).rejects.toMatchObject({ status: 400, code: "invalid_binding" });
    await expect(app.previewAddress(slug)).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    { url: "javascript:alert(1)" }, { url: "/api/preview/a~k/" }, { url: "http://other.example.org/api/preview/a~k/" }, { url: "https://studio.example.org/api/preview/a~k/" },
    { url: "http://a:b@studio.example.org/api/preview/a~k/" }, { url: "http://studio.example.org/api/preview/../../oauth/authorize" },
    { versionId: "" }, { binding: 1 }, { binding: "" }, { expiresAt: "soon" }, { expiresAt: -1 },
  ])("refuses an answer with %j", async change => {
    const answer = { url: "http://studio.example.org/api/preview/a~k/", versionId: "v", binding: randomUUID(), expiresAt: 1, ...change };
    await expect(client(async () => Response.json(answer)).previewAddress("a")).rejects.toThrow("Invalid preview address");
  });

  it("refuses a renewal that answers for another page", async () => {
    const binding = randomUUID(), answer = { url: "http://studio.example.org/api/preview/a~k/", versionId: "v", binding, expiresAt: 1 };
    const app = client(async () => Response.json(answer));
    expect(await app.previewAddress("a", { binding })).toEqual(answer);
    const withId = { ...answer, artifactId: "site_stable" };
    expect(await client(async () => Response.json(withId)).previewAddress("a")).toEqual(withId);
    for (const artifactId of ["", "other/slug", false, null]) {
      expect(await client(async () => Response.json({ ...answer, artifactId })).previewAddress("a")).toEqual(answer);
    }
    for (const uses of [[], ["db", "later"]]) expect(await client(async () => Response.json({ ...answer, uses })).previewAddress("a")).toEqual({ ...answer, uses });
    for (const uses of ["db", [1], null]) expect(await client(async () => Response.json({ ...answer, uses })).previewAddress("a")).toEqual(answer);
    answer.url = " http://@studio.example.org/api/preview/a~k/";
    expect((await app.previewAddress("a", { binding })).url, "as it was checked").toBe("http://studio.example.org/api/preview/a~k/");
    await expect(app.previewAddress("a", { binding: randomUUID() })).rejects.toThrow("Invalid preview address");
  });
});

it("writes no part of an answer to a log or to analytics", async () => {
  const written: unknown[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, method).mockImplementation((...line) => void written.push(line));
  for (const stream of [process.stdout, process.stderr]) vi.spyOn(stream, "write").mockImplementation(line => { written.push(String(line)); return true; });
  vi.stubEnv("RESLOPE_POSTHOG_KEY", "phc_example");
  const events: { event: string; properties: Headers }[] = [];
  __setAnalyticsSinkForTests({ capture: message => events.push(message as never), identify: message => events.push(message as never) });
  try {
    const owner = await member(), { slug } = await publish(owner), { url, binding } = await address(slug, owner.headers);
    await address(slug, owner.headers, "?binding=" + binding);
    for (const path of ["", "a.png", "missing.png", "..%5Csecret"]) await send(url + path);
    await call(owner, "DELETE", "/api/v1/artifacts/" + slug);
    await send(url);
    await vi.waitFor(() => expect(events.length).toBeGreaterThan(0));
    const seen = JSON.stringify([written, events]);
    expect(seen).not.toContain(url.split("~")[1].slice(0, -1));
    expect(seen).not.toContain(binding);
  } finally {
    __setAnalyticsSinkForTests(null);
    vi.restoreAllMocks();
  }
});

it("lets an app into the comments of a link with a passcode only after its person has written there, and not into the artifact's own", async () => {
  const owner = await member(), reader = await member(), { slug, versionId } = await publish(owner), item = `/api/v1/artifacts/${slug}`;
  const { token, passcode, share: { id: shareId } } = await (await call(owner, "POST", `${item}/shares`, { mode: "comment", policy: "passcode", versionId })).json();
  const { discussion: { siteId } } = await (await call(owner, "GET", `${item}?view=metadata&controls=reader`)).json();
  const main = { siteId, versionId, entry: { kind: "main" } }, scope = { ...main, entry: { kind: "share", shareId } }, query = `?versionId=${versionId}&shareId=${shareId}`;
  const said = (body: string) => ({ body, bodyFormat: "lightweight", mentions: [], clientRequestId: randomUUID() }), about = (scope: object, body: string) => ({ ...said(body), scope, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } });
  const app = await (await appOf(reader)).session();
  const as = (headers: Headers, method: string, path: string, body?: unknown) => send(path, { method, headers: { origin: base(), "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const statusOf = async (method: string, path: string, body?: unknown) => (await as(app, method, item + path, body)).status;
  const page = `/preview-address?v=${versionId}`, reads = () => Promise.all([page, `/comments/permissions${query}`, `/comments${query}`, `/comments/unread${query}`].map(path => statusOf("GET", path)));
  expect(await reads()).toEqual([404, 404, 404, 404]);

  // In the browser, with the link and its passcode.
  const unlocked = (await as({}, "POST", `/api/v1/shares/${token}/unlock`, { passcode })).headers.get("set-cookie")!.split(";")[0];
  const browser = { ...reader.headers, cookie: [new globalThis.Headers(reader.headers).get("cookie"), unlocked].filter(Boolean).join("; "), "x-artifact-share": token };
  const { thread: { id } } = await (await as(browser, "POST", `${item}/comments`, about(scope, "Through the link"))).json();
  await call(owner, "POST", `${item}/comments/${id}/messages`, said("An answer"));

  const [notice] = (await (await as(app, "GET", "/api/v1/notifications")).json()).items;
  expect(await (await as(app, "GET", `/api/v1/notifications/${notice.id}`)).json()).toMatchObject({ slug, threadId: id, filePath: "index.html", scope });
  expect(await reads()).toEqual([200, 200, 200, 200]);
  expect(await statusOf("POST", `/comments/${id}/messages`, said("From the app"))).toBe(200);
  expect(await statusOf("POST", "/comments", about(scope, "New from the app"))).toBe(201);
  // Neither the artifact's own comments, nor the versions and the list of files that a copy needs.
  for (const path of [`/comments/permissions?versionId=${versionId}`, `/comments?versionId=${versionId}&history=true`, "/versions", `/export?manifest=1&version=${versionId}`]) expect(await statusOf("GET", path), path).toBe(404);
  expect(await statusOf("POST", "/comments", about(main, "Not here"))).toBe(404);
  expect((await (await call(owner, "GET", `${item}/comments?versionId=${versionId}&history=true`)).json()).items).toEqual([]);

  await call(owner, "PATCH", `${item}/shares/${shareId}`, { policy: "passcode", passcode: "brandnew" });
  expect(await reads()).toEqual([404, 404, 404, 404]);
  expect(await statusOf("POST", `/comments/${id}/messages`, said("Too late"))).toBe(404);
});
