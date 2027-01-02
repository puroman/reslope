import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importDue } from "@/lib/application/hosted-sites/imports";
import { sendDue } from "@/lib/application/hosted-sites/webhooks";
import { writeConnectorDocuments } from "@/lib/application/connector-data";
import { rbacQuery } from "@/lib/db";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { account, call, grant, liveSite, notices, sitesOff, sitesOn, type Account } from "./fixtures/sites-api";

type Sent = { url: string; headers: Record<string, string>; body: Record<string, any>; text: string };
let sent: Sent[] = [], answer: (url: string) => Response, addresses: Record<string, string> = {};
beforeEach(() => {
  sitesOn();
  sent = []; answer = () => new Response("ok"); addresses = {};
  __setSafeFetchTransportForTests({
    lookup: async host => { if (host === "missing.example") throw new Error("no such name"); return [{ address: addresses[host] ?? "93.184.215.14" }]; },
    fetch: async (url, init) => { const text = String(init.body ?? ""); sent.push({ url, headers: Object.fromEntries(new Headers(init.headers)), body: text ? JSON.parse(text) : {}, text }); return answer(url); },
  });
});
afterEach(async () => { __setSafeFetchTransportForTests(null); await sitesOff(); });

const rules = JSON.stringify({ schemaVersion: 1, collections: { posts: { public: true, publicFields: ["slug", "title"], fields: { slug: { type: "slug", required: true }, title: { type: "string", required: true }, secret: { type: "string" } } } },
  routes: [{ path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug" }] });
const files = { "reslope.site.json": rules, "public/index.html": "<h1>Home</h1>", "templates/post.html": "<h1>{{ record.title }}</h1>" };
type Live = Awaited<ReturnType<typeof liveSite>>;
const code = async (token: string | Account, method: string, path: string, body?: unknown) => { const given = await call(token, method, path, body); return given.json?.code ?? given.status; };
const hook = async (site: Live, more: object = {}) => site.ask("POST", site.at + "/site/webhooks", { url: "https://hooks.example/reslope", ...more });
const later = (hours: number) => Date.now() + hours * 3_600_000;
const types = () => sent.map(one => one.body.type);

describe("webhooks", () => {
  it("signs a message about each change and puts no content into it", async () => {
    const owner = await account(), site = await liveSite(owner, files), { webhook, secret } = await hook(site);
    expect(secret).toMatch(/^whsec_/);
    expect(JSON.stringify((await site.ask("GET", site.at + "/site/webhooks")).webhooks)).not.toContain(secret);
    const { record } = await site.ask("POST", site.at + "/records/posts", { id: "one", data: { slug: "one", title: "A title", secret: "Nobody may know" }, publish: true });
    await call(site.token, "POST", site.at + "/records/posts/one/comments", { body: "A private comment" });
    await site.ask("POST", `${site.at}/hosts/${site.host}/disable`);
    await site.ask("POST", site.at + "/site/unpublish", {});
    await sendDue(Date.now());

    expect(types().sort()).toEqual(["comment.created", "host.disabled", "ping", "record.published", "site.unpublished"]);
    const published = sent.find(one => one.body.type === "record.published")!;
    expect(published.body).toMatchObject({ artifact: { slug: site.slug }, data: { collection: "posts", record: "one", revision: record.revision.id } });
    expect(sent.map(one => one.text).join()).not.toMatch(/Nobody may know|A title|A private comment/);
    const [, time, signature] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(published.headers["reslope-signature"])!;
    expect(signature).toBe(createHmac("sha256", secret).update(`${time}.${published.text}`).digest("hex"));
    expect(Math.abs(Number(time) * 1000 - Date.now())).toBeLessThan(60_000);

    const { deliveries } = await site.ask("GET", `${site.at}/site/webhooks/${webhook.id}/deliveries`);
    expect(deliveries).toHaveLength(5);
    expect(deliveries.every((one: any) => one.state === "sent" && one.status === 200)).toBe(true);
    await site.ask("POST", `${site.at}/site/webhooks/${webhook.id}/deliveries/${deliveries.find((one: any) => one.event === "record.published").id}`);
    await sendDue(Date.now());
    expect(sent.at(-1)!.body.id).toBe(published.body.id);
    await site.ask("DELETE", `${site.at}/site/webhooks/${webhook.id}`);
    expect(await rbacQuery("SELECT id FROM hosted_sites_deliveries")).toEqual([]);
  });

  it("tries again with longer waits, then switches the webhook off and tells the owner", async () => {
    const owner = await account(), site = await liveSite(owner, files), { webhook } = await hook(site, { events: ["site.unpublished"] });
    answer = () => new Response("no", { status: 500 });
    await sendDue(Date.now());
    await sendDue(Date.now());
    expect(sent).toHaveLength(1);
    const list = async () => (await site.ask("GET", `${site.at}/site/webhooks/${webhook.id}/deliveries`)).deliveries;
    expect(await list()).toMatchObject([{ state: "waiting", attempts: 1, status: 500 }]);
    for (let attempt = 0; attempt < 7; attempt++) { await rbacQuery("UPDATE hosted_sites_deliveries SET next_at=1 WHERE state='waiting'"); await sendDue(Date.now()); }
    expect(await list()).toMatchObject([{ state: "failed", attempts: 8 }]);
    expect((await site.ask("GET", site.at + "/site/webhooks")).webhooks).toMatchObject([{ enabled: false, disabledReason: "Every attempt failed" }]);
    expect((await notices(owner)).at(-1)).toContain("was switched off");
    await site.ask("POST", site.at + "/site/unpublish", {});
    expect(await list()).toHaveLength(1);
    expect(await code(site.token, "POST", `${site.at}/site/webhooks/${webhook.id}/deliveries/${(await list())[0].id}`)).toBe("webhook_disabled");
    answer = () => new Response(null, { status: 204 });
    expect((await site.ask("PATCH", `${site.at}/site/webhooks/${webhook.id}`, { enabled: true })).webhook.enabled).toBe(true);
  });

  it("reaches no private address, unless the operator names it", async () => {
    const site = await liveSite(await account(), files), refused = (url: string) => code(site.token, "POST", site.at + "/site/webhooks", { url });
    addresses = { "metadata.example": "169.254.169.254", "lan.example": "192.168.1.5", "loop.example": "127.0.0.1" };
    for (const url of ["https://metadata.example/", "https://lan.example/", "https://loop.example/", "https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://user:pass@hooks.example/"]) expect(await refused(url), url).toBe("destination_refused");
    expect(await refused("https://missing.example/")).toBe("unknown_destination");
    expect(await refused("http://hooks.example/")).toBe("invalid_input");

    // The DNS can change after the webhook was saved.
    await hook(site);
    addresses["hooks.example"] = "10.0.0.1";
    await sendDue(Date.now());
    expect(sent).toEqual([]);
    vi.stubEnv("RESLOPE_PRIVATE_DESTINATIONS", "other.example, hooks.example");
    await rbacQuery("UPDATE hosted_sites_deliveries SET next_at=1");
    await sendDue(Date.now());
    expect(types()).toEqual(["ping"]);
  });

  it("ends with the right of the token or the person that registered it", async () => {
    const owner = await account(), site = await liveSite(owner, files), other = await grant(site.managing, { scopes: ["sites:write"], artifacts: [site.slug] });
    const made = (await call(other.token, "POST", site.at + "/site/webhooks", { url: "https://hooks.example/a" })).json;
    expect(await code(await account("stranger"), "GET", site.at + "/site/webhooks")).toBe("not_found");
    const preview = await grant(site.managing, { scopes: ["sites:preview"], artifacts: [site.slug] });
    expect(await code(preview.token, "POST", site.at + "/site/webhooks", { url: "https://hooks.example/b" })).toBe("insufficient_scope");
    await sendDue(Date.now());
    expect(types()).toEqual(["ping"]);
    await call(site.managing, "DELETE", "/api/v1/me/agent-grants/" + other.grant.id);
    await site.ask("POST", site.at + "/site/unpublish", {});
    await sendDue(Date.now());
    expect(types()).toEqual(["ping"]);
    expect((await site.ask("GET", site.at + "/site/webhooks")).webhooks).toMatchObject([{ id: made.webhook.id, enabled: false }]);
  });
});

describe("imports from another CMS", () => {
  const items = (title = "First") => ({ data: { posts: [{ id: 1, slug: "first", attributes: { title } }, { id: 2, slug: "second", attributes: { title: "Second" } }, { id: 3, slug: "NOT A SLUG", attributes: { title: "Third" } }, { slug: "no-id" }] } });
  const settings = { url: "https://cms.example/api/posts?limit=100", collection: "posts", items: "data.posts", fields: { slug: "slug", title: "attributes.title" }, key: "cms-key-1234" };

  it("saves what changed as drafts, with the same checks, and publishes nothing", async () => {
    vi.stubEnv("RESLOPE_SECRET_KEYS", "active:" + "38".repeat(32));
    const site = await liveSite(await account(), files), at = site.at + "/site/imports/blog";
    answer = () => Response.json(items());
    expect((await site.ask("PUT", at, settings)).import).toMatchObject({ name: "blog", hasKey: true, everyMinutes: null });
    const run = await site.ask("POST", at + "/run");
    expect(run).toMatchObject({ read: 4, created: 2, changed: 0, unchanged: 0, failed: [{ id: "3" }, { id: null }] });
    expect(sent).toMatchObject([{ url: settings.url, headers: { authorization: "Bearer cms-key-1234" } }]);
    expect((await site.ask("GET", site.at + "/records/posts/1"))).toMatchObject({ data: { slug: "first", title: "First" }, record: { published: false, state: "draft" } });
    expect(await code(site.token, "GET", site.at + "/records/posts/3")).toBe("not_found");

    await site.ask("PATCH", site.at + "/records/posts/1", { data: { secret: "Written here" } });
    expect(await site.ask("POST", at + "/run")).toMatchObject({ created: 0, changed: 0, unchanged: 2 });
    answer = () => Response.json(items("Changed there"));
    expect(await site.ask("POST", at + "/run")).toMatchObject({ changed: 1, unchanged: 1 });
    expect((await site.ask("GET", site.at + "/records/posts/1")).data).toEqual({ slug: "first", title: "Changed there", secret: "Written here" });

    const [row] = await rbacQuery("SELECT * FROM hosted_sites_imports"), stored = JSON.stringify(row) + JSON.stringify(await site.ask("GET", site.at + "/site/imports")) + JSON.stringify(await rbacQuery("SELECT after_state FROM hosted_sites_audit"));
    expect(stored).not.toContain("cms-key-1234");
    // The key stays for the same server and never goes to another one.
    expect((await site.ask("PUT", at, { ...settings, key: undefined, url: "https://cms.example/other" })).import.hasKey).toBe(true);
    expect((await site.ask("PUT", at, { ...settings, key: undefined, url: "https://evil.example/" })).import.hasKey).toBe(false);
  });

  it("runs by itself while its token holds, and stops after it failed several times", async () => {
    const owner = await account(), site = await liveSite(owner, files), at = site.at + "/site/imports/blog", list = async () => (await site.ask("GET", site.at + "/site/imports")).imports[0];
    expect(await code(site.token, "PUT", at, { ...settings, every: "1m" })).toBe("invalid_interval");
    expect(await code(site.token, "PUT", at, { ...settings, fields: { nothing: "a" } })).toBe("unknown_field");
    await site.ask("PUT", at, { ...settings, every: "1h" });
    answer = () => Response.json(items());
    await importDue(Date.now());
    await importDue(Date.now());
    expect(sent).toHaveLength(1);
    expect(await list()).toMatchObject({ lastResult: { ok: true, created: 2 }, everyMinutes: 60 });

    answer = () => new Response("<html>cms-key-1234", { status: 200 });
    for (let hour = 2; hour < 12; hour += 2) await importDue(later(hour));
    expect(await list()).toMatchObject({ nextAt: null, stoppedReason: "It failed several times in a row", lastResult: { ok: false, message: "cms.example did not answer with JSON." } });
    expect((await notices(owner)).at(-1)).toContain(`The import "blog" of "My site" stopped.`);

    answer = () => Response.json(items("New"));
    await site.ask("PUT", at, { ...settings, every: "1h" });
    const [{ id }] = await rbacQuery("SELECT id FROM hosted_sites_grants");
    await call(site.managing, "DELETE", "/api/v1/me/agent-grants/" + id);
    await importDue(later(24));
    expect(sent).toHaveLength(6);
    expect((await rbacQuery("SELECT stopped_reason FROM hosted_sites_imports"))[0].stopped_reason).toBe("Its account or token may not do this any more");
  });

  it("lets a connector of the artifact write drafts of its content too", async () => {
    const owner = await account(), site = await liveSite(owner, files);
    await rbacQuery("UPDATE versions SET capabilities=$2 WHERE id=$1", [site.version, JSON.stringify({ db: { rules: [{ path: "", read: "view", write: "owner" }] }, connectors: { cms: { type: "http", host: "cms.example", every: "1h", requests: { posts: { get: "/posts", into: { collection: "posts", key: "slug" }, keep: ["slug", "title"] } } } } })]);
    await writeConnectorDocuments(site.id, "cms", [{ path: "posts/one", data: { slug: "one", title: "One" } }]);
    expect(await writeConnectorDocuments(site.id, "cms", [{ path: "posts/one", data: { slug: "one", title: "One" } }])).toEqual([]);
    expect(await site.ask("GET", site.at + "/records/posts/one")).toMatchObject({ data: { title: "One" }, record: { published: false, revision: { number: 1, credentialId: "connector:cms" } } });
    await expect(writeConnectorDocuments(site.id, "cms", [{ path: "posts/two", data: { title: "No slug" } }])).rejects.toThrow("slug is required");
  });
});

it("leaves nothing behind for a new owner", async () => {
  const site = await liveSite(await account(), files);
  await hook(site);
  await site.ask("PUT", site.at + "/site/imports/blog", { url: "https://cms.example/", collection: "posts", fields: { title: "title" } });
  const { handOver } = await import("@/lib/hosted-sites/publishing");
  await handOver(rbacQuery, { id: site.id, title: "x", ownerId: null }, (await account("new")).id, Date.now());
  expect([...await rbacQuery("SELECT id FROM hosted_sites_webhooks"), ...await rbacQuery("SELECT id FROM hosted_sites_imports")]).toEqual([]);
});
