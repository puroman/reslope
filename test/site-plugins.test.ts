import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendDue } from "@/lib/application/hosted-sites/webhooks";
import { rbacQuery } from "@/lib/db";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { account, audited, call, grant, liveSite, manager, sitesOff, sitesOn, visitor, type Account } from "./fixtures/sites-api";

beforeEach(() => sitesOn());
afterEach(async () => { __setSafeFetchTransportForTests(null); await sitesOff(); });

const AT = "/api/v1/admin/sites-plugins";
const source = (manifest: object, code = "") => `export const plugin = ${JSON.stringify({ api: 1, name: "demo", version: "1.0.0", description: "For tests", ...manifest })};\n${code}`;
const rules = (more: object = {}) => JSON.stringify({ schemaVersion: 1, plugins: ["demo"], collections: { posts: { public: true, publicFields: ["slug", "title"], fields: { slug: { type: "slug", required: true }, title: { type: "string" }, hidden: { type: "string" } } } }, ...more });
const files = (more: object = {}) => ({ "reslope.site.json": rules(more), "public/index.html": "<title>Home</title><h1>Home</h1>", "public/words.txt": "one two" });
const code = async (token: string | Account, method: string, path: string, body?: unknown) => { const given = await call(token, method, path, body); return given.json?.code ?? given.status; };
/** An agent with plugins:admin alone, of an administrator. */
async function administrator() {
  const admin = await account("admin");
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", admin.email);
  const { token } = await grant(await manager(admin), { scopes: ["plugins:admin"] });
  const ask = async (method: string, path: string, body?: unknown) => { const given = await call(token, method, AT + path, body); if (given.status !== 200) throw new Error(given.text); return given.json; };
  return { admin, token, ask, install: (text: string) => ask("POST", "", { code: text }) };
}

describe("plugins", () => {
  it("are installed by administrators alone, and run only with what was allowed", async () => {
    const { token, ask, install } = await administrator(), owner = await account(), text = source({ capabilities: { records: true, network: ["api.example"] }, settings: { color: { type: "string", options: ["red", "blue"], required: true }, key: { type: "string", secret: true } } });
    const { token: weak } = await grant(await manager(owner), { scopes: ["sites:write"], allowCreate: true });
    for (const by of [owner, weak]) expect([401, 403, "insufficient_scope", "forbidden", "not_found"]).toContain(await code(by, "POST", AT, { code: text }));
    expect(await code(token, "POST", AT, { code: "export const plugin = { api: 2 }" })).toBe("invalid_plugin");
    expect(await code(token, "POST", AT, { code: "export const plugin = (() => { for (;;); })()" })).toBe("invalid_plugin");

    expect((await install(text)).plugin).toMatchObject({ name: "demo", enabled: false, asks: ["records", "network:api.example"] });
    expect(await code(token, "POST", AT + "/demo/enable", { allow: ["records"] })).toBe("capabilities_not_allowed");
    expect(await code(token, "POST", AT + "/demo/enable", { allow: ["records", "files", "network:api.example"] })).toBe("not_asked_for");
    expect(await code(token, "POST", AT + "/demo/enable", { allow: ["records", "network:api.example"] })).toBe("settings_missing");
    expect(await code(token, "PATCH", AT + "/demo", { settings: { color: "green" } })).toBe("invalid_setting");
    await ask("PATCH", "/demo", { settings: { color: "red", key: "plugin-secret-1" } });
    expect((await ask("POST", "/demo/enable", { allow: ["records", "network:api.example"] })).plugin.enabled).toBe(true);
    const shown = await call(token, "GET", AT + "/demo");
    expect(shown.json.plugin.settings).toMatchObject({ color: { value: "red" }, key: { secret: true, set: true } });
    expect(shown.text + JSON.stringify(await rbacQuery("SELECT after_state FROM hosted_sites_audit"))).not.toContain("plugin-secret-1");

    // A new version that asks for more waits for a new answer.
    expect((await install(text.replace('"1.0.0"', '"1.1.0"'))).plugin).toMatchObject({ version: "1.1.0", enabled: true });
    expect((await install(text.replace('"records":true', '"records":true,"files":true'))).plugin).toMatchObject({ enabled: false, missing: ["files"] });
    expect((await ask("DELETE", "/demo"))).toEqual({ removed: "demo", sites: [] });
    for (const action of ["plugin_install", "plugin_enable", "plugin_configure", "plugin_remove"]) expect((await audited(action)).length, action).toBeGreaterThan(0);
  });

  it("answer free addresses and change pages, and the server keeps its headers and its addresses", async () => {
    const { ask, install } = await administrator(), text = source({ capabilities: { records: true, files: true }, routes: ["/search.json", "/words.txt", "/page"], render: true }, `
      export async function route({ path, query }) {
        if (path === "/page") return { type: "text/html", body: "<title>Made</title><p>made" };
        const { items } = await reslope.records({ collection: "posts", limit: 10, offset: 0 });
        return { type: "application/json", body: JSON.stringify({ q: query.q ?? null, items, words: await reslope.file("public/words.txt"), reach: typeof reslope.request, rules: await reslope.file("../other") }) };
      }
      export const render = ({ html, site }) => html.replace("</h1>", " of " + site.host + "</h1>");`);
    await install(text);
    await ask("POST", "/demo/enable", { allow: ["files", "records"] });
    const site = await liveSite(await account(), files()), get = visitor();
    await site.ask("POST", site.at + "/records/posts", { id: "a", data: { slug: "a", title: "A", hidden: "private words" }, publish: true });
    await site.ask("POST", site.at + "/records/posts", { id: "b", data: { slug: "b", title: "Only a draft" } });

    const home = await get(site.host + "/");
    expect(home.text).toContain(`<h1>Home of ${site.host}</h1>`);
    const answer = await get(site.host + "/search.json?q=x");
    expect(JSON.parse(answer.text)).toMatchObject({ q: "x", words: "one two", reach: "undefined", rules: null, items: [{ id: "a", data: { title: "A" } }] });
    expect(answer.text).not.toMatch(/private words|Only a draft/);
    expect(JSON.parse((await get(site.host + "/search.json?q=y")).text).q).toBe("y");
    expect(answer.headers.get("content-security-policy")).toBe(home.headers.get("content-security-policy"));
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await get(site.host + "/words.txt")).text).toBe("one two");
    expect(await get(site.host + "/page")).toMatchObject({ status: 200, text: expect.stringContaining("<p>made") });

    const { preview } = await site.ask("POST", site.at + "/site/previews", {});
    expect((await site.ask("GET", `${site.at}/site/previews/${preview.id}/page?path=/page`)).text).toContain("<p>made");

    // A change of the plugin counts from the next request.
    await ask("POST", "/demo/disable");
    expect((await get(site.host + "/")).text).toContain("<h1>Home</h1>");
    expect((await get(site.host + "/search.json")).status).toBe(404);
    const { version } = await site.ask("POST", site.at + "/site/versions", { files: files() });
    expect(await code(site.token, "POST", site.at + "/site/publish", { version })).toBe("plugin_unavailable");
  });

  it("leaves a page as it is when a plugin fails", async () => {
    const { ask, install } = await administrator(), log = vi.spyOn(console, "error").mockImplementation(() => {});
    await install(source({ render: true, routes: ["/loop"] }, `export const render = () => { throw new Error("broken"); }; export const route = () => { for (;;); };`));
    await ask("POST", "/demo/enable", {});
    const site = await liveSite(await account(), files()), get = visitor();
    expect(await get(site.host + "/")).toMatchObject({ status: 200, text: expect.stringContaining("<h1>Home</h1>") });
    expect((await get(site.host + "/loop")).status).toBe(503);
    expect(log.mock.calls.join()).toContain("ran too long");
  });

  it("check the fields of their own kinds on every way to a record", async () => {
    const { ask, install } = await administrator();
    await install(source({ fieldTypes: { hex: { description: "A colour" } } }, `export const validate = ({ type, value }) => /^#[0-9a-f]{6}$/.test(value) ? null : "must be a colour such as #ff0000.";`));
    await ask("POST", "/demo/enable", {});
    const collections = (use: string) => ({ collections: { paints: { fields: { color: { type: "custom", use, required: true } } } } }), site = await liveSite(await account(), files(collections("demo/hex")));
    const write = (color: unknown) => call(site.token, "POST", site.at + "/records/paints", { data: { color } });
    expect((await write("red")).json).toMatchObject({ code: "invalid_record", error: "color must be a colour such as #ff0000." });
    expect((await write("#ff0000")).status).toBe(200);
    expect((await call(site.token, "POST", site.at + "/site/records/import", { records: [{ collection: "paints", data: { color: "#00ff00" } }, { collection: "paints", data: { color: "no" } }] })).json.error).toContain("Record 2: color must be a colour");
    expect(await code(site.token, "POST", site.at + "/site/versions", { files: files(collections("other/hex")) })).toBe("invalid_site_rules");
    await ask("POST", "/demo/disable");
    expect((await write("#ff0000")).json.code).toBe("plugin_unavailable");
  });

  it("hear of events after the change, and reach only the allowed host names", async () => {
    const sent: { url: string; headers: Headers; body: string }[] = [];
    __setSafeFetchTransportForTests({ lookup: async () => [{ address: "93.184.215.14" }], fetch: async (url, init) => { sent.push({ url, headers: new Headers(init.headers), body: String(init.body) }); return new Response("ok"); } });
    const { ask, install } = await administrator();
    await install(source({ events: ["record.published"], capabilities: { network: ["api.example"] }, settings: { key: { type: "string", secret: true } } }, `export async function event({ type, data, settings }) {
      const { status } = await reslope.request("https://api.example/hook", { method: "POST", headers: { "X-Key": settings.key }, body: JSON.stringify({ type, ...data, color: settings.color }) });
      if (status === 200) await reslope.request("https://evil.example/", {});
    }`));
    await ask("PATCH", "/demo", { settings: { key: "plugin-secret-2" } });
    await ask("POST", "/demo/enable", { allow: ["network:api.example"] });
    const site = await liveSite(await account(), files());
    await site.ask("POST", site.at + "/records/posts", { id: "a", data: { slug: "a" }, publish: true });
    await sendDue(Date.now());
    expect(sent).toHaveLength(1);
    expect(sent[0].headers.get("x-key")).toBe("plugin-secret-2");
    expect(JSON.parse(sent[0].body)).toMatchObject({ type: "record.published", collection: "posts", record: "a" });
    expect(await rbacQuery("SELECT state,attempts,error FROM hosted_sites_deliveries")).toMatchObject([{ state: "waiting", error: expect.stringContaining("may not reach evil.example") }]);
  });
});
