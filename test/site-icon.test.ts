// The icon of a site: what somebody set, else what the version has, else the icon of this server.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { purgeDeletedSite } from "@/lib/db-sites";
import { account, audited, call, grant, liveSite, sitesOff, sitesOn, visitor } from "./fixtures/sites-api";

beforeEach(() => sitesOn({ RESLOPE_SITES_PREVIEW_DOMAIN: "previews.example.net" }));
afterEach(sitesOff);

const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/></svg>`;
const base64 = (text: string) => Buffer.from(text).toString("base64");
const page = '<!doctype html><html><head><title>Hi</title><link rel="shortcut icon" href="/mine.png"><link rel="apple-touch-icon" href="/touch.png"></head><body>Hi</body></html>';
const files = { "public/index.html": page, "public/kept.html": page, "reslope.site.json": JSON.stringify({ schemaVersion: 1, routes: [{ path: "/kept", file: "public/kept.html", preserveHead: true }], notFound: { file: "public/kept.html" } }) };
const pixel = async (body: Uint8Array) => [...(await sharp(body).raw().toBuffer()).subarray(0, 3)];
type Live = Awaited<ReturnType<typeof liveSite>>;
const shown = (site: Live) => site.ask("GET", site.at + "/site/icon").then(answer => answer.icon);
const colorOf = async (site: Live) => pixel(Buffer.from((await shown(site)).base64, "base64"));
const code = async (token: string, method: string, path: string, body?: unknown) => { const answer = await call(token, method, path, body); return [answer.status, answer.json?.code]; };

describe("the icon of a site", () => {
  it("is the one of this server until the version names one, and a setting wins over both", async () => {
    const site = await liveSite(await account(), files), visit = visitor(), icon = site.host + "/favicon.ico";
    expect(await shown(site)).toEqual({ source: "server" });
    const own = await visit(icon);
    expect([own.status, own.headers.get("content-type"), own.text]).toEqual([200, "image/x-icon", "the icon of this server"]);
    expect((await visit(icon, { "if-none-match": own.headers.get("etag")! })).status).toBe(304);
    expect((await visit(site.host + "/")).text).toContain('<link rel="shortcut icon" href="/mine.png">');

    const named = await site.ask("PATCH", site.at + "/site/files", { set: { "reslope.json": '{"icon":"img/icon.svg"}', "img/icon.svg": svg("#00f") } });
    await site.ask("POST", site.at + "/site/publish", { version: named.version });
    expect(await shown(site)).toMatchObject({ source: "version", version: named.version, path: "img/icon.svg" });
    expect(await colorOf(site)).toEqual([0, 0, 255]);
    expect((await visit(icon)).headers.get("content-type")).toBe("image/png");
    expect((await visit(site.host + "/img/icon.svg")).status).toBe(404);

    const filed = await site.ask("PATCH", site.at + "/site/files", { set: { "public/favicon.ico": "my own file" } });
    await site.ask("POST", site.at + "/site/publish", { version: filed.version });
    expect(await shown(site)).toEqual({ source: "version", version: filed.version, path: "public/favicon.ico" });
    expect((await visit(icon)).text).toBe("my own file");

    const { icon: set } = await site.ask("PUT", site.at + "/site/icon", { content: base64(svg("#f00")) });
    expect(set).toMatchObject({ source: "setting", type: "image/png" });
    expect(await colorOf(site)).toEqual([255, 0, 0]);
    expect((await visit(icon)).headers.get("content-type")).toBe("image/png");
    const changed = (await visit(site.host + "/")).text, link = /<link rel="icon" type="image\/png" href="(\/favicon\.ico\?v=[a-f0-9]{16})">/.exec(changed)?.[1];
    expect(link).toBeTruthy();
    expect(changed).not.toContain("/mine.png");
    expect(changed).toContain('<link rel="apple-touch-icon" href="/touch.png">');
    expect((await visit(site.host + link!)).headers.get("content-type")).toBe("image/png");
    expect((await visit(site.host + "/nowhere")).text).toContain(link);
    expect((await visit(site.host + "/kept")).text).toContain("/mine.png");

    expect((await site.ask("DELETE", site.at + "/site/icon")).icon.path).toBe("public/favicon.ico");
    expect((await visit(icon)).text).toBe("my own file");
    expect((await visit(site.host + "/")).text).toContain("/mine.png");
    expect((await audited("site_icon_set")).length + (await audited("site_icon_remove")).length).toBe(2);
  });

  it("leaves an address alone that the site redirects or closed, and shows nothing of a site that is offline", async () => {
    const rules = (more: object) => ({ "public/index.html": page, "reslope.site.json": JSON.stringify({ schemaVersion: 1, ...more }) }), visit = visitor();
    const moved = await liveSite(await account(), rules({ redirects: [{ from: "/favicon.ico", to: "/mine.png" }] }), "a.example.dev");
    const gone = await liveSite(await account(), rules({ gone: ["/favicon.ico"] }), "b.example.dev");
    expect((await visit("a.example.dev/favicon.ico")).status).toBe(301);
    expect((await visit("b.example.dev/favicon.ico")).status).toBe(410);
    await gone.ask("PUT", gone.at + "/site/icon", { content: base64(svg("#f00")) });
    expect((await visit("b.example.dev/favicon.ico")).status).toBe(200);
    await gone.ask("PUT", gone.at + "/site/access", { audience: "private" });
    expect((await visit("b.example.dev/favicon.ico")).status).toBe(404);
    expect((await visit("c.example.dev/favicon.ico")).status).toBe(404);
    await rbacQuery("UPDATE sites SET deleted_at=1 WHERE id=$1", [gone.id]);
    await purgeDeletedSite(gone.id, 2, 2, async () => {});
    expect(await rbacQuery("SELECT site_id FROM hosted_sites_icons")).toEqual([]);
    expect(moved.slug).toBeTruthy();
  });

  it("refuses what cannot be drawn, a token that may not publish and a site that needs approvals", async () => {
    const site = await liveSite(await account(), files), at = site.at + "/site/icon", content = base64(svg("#f00"));
    expect(await code(site.token, "PUT", at, { content: base64("no picture") })).toEqual([422, "icon_not_readable"]);
    expect(await code(site.token, "PUT", at, { content: "***" })).toEqual([422, "invalid_input"]);
    expect(await code(site.token, "PUT", at, { content: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64") })).toEqual([413, "icon_too_large"]);
    const writer = (await grant(site.managing, { scopes: ["sites:write"], artifacts: [site.slug] })).token, elsewhere = (await grant(site.managing, { scopes: ["sites:publish"], artifacts: [site.slug], hostnames: ["other.example.dev"] })).token;
    expect(await code(writer, "PUT", at, { content })).toEqual([403, "insufficient_scope"]);
    expect((await code(elsewhere, "PUT", at, { content }))[0]).toBe(403);
    expect((await code(elsewhere, "DELETE", at))[0]).toBe(403);
    await site.ask("PUT", at, { content });
    await rbacQuery("UPDATE hosted_sites_state SET require_review=1 WHERE site_id=$1", [site.id]);
    expect(await code(site.token, "PUT", at, { content: base64(svg("#0f0")) })).toEqual([409, "review_required"]);
    expect(await shown(site)).toMatchObject({ source: "setting" });
    expect((await site.ask("DELETE", at)).icon).toEqual({ source: "server" });
  });

  it("is in a preview too, and goes with the token that set it", async () => {
    const site = await liveSite(await account(), files), visit = visitor();
    await site.ask("PUT", site.at + "/site/icon", { content: base64(svg("#f00")) });
    const { preview, url } = await site.ask("POST", site.at + "/site/previews", {}), address = url.replace("https://", "");
    const cookie = (await visit(address)).headers.get("set-cookie")!.split(";")[0], host = address.split("/")[0];
    expect((await visit(host + "/", { cookie })).text).toMatch(/href="\/favicon\.ico\?v=[a-f0-9]{16}"/);
    const drawn = await visit(host + "/favicon.ico", { cookie });
    expect([drawn.status, drawn.headers.get("content-type"), drawn.headers.get("cache-control")]).toEqual([200, "image/png", "private, no-store"]);
    expect((await visit(host + "/favicon.ico")).status).toBe(404);
    expect((await site.ask("GET", `${site.at}/site/previews/${preview.id}/page?path=/`)).text).toContain("/favicon.ico?v=");

    const [{ credential_id }] = await rbacQuery("SELECT credential_id FROM hosted_sites_icons"), id = String(credential_id).slice(4);
    const taken = await call(site.managing, "POST", `/api/v1/me/agent-grants/${id}/revoke-and-recover`, { apply: true });
    expect(taken.json.changes).toContainEqual(expect.objectContaining({ change: "remove_icon", target: "icon" }));
    expect(await rbacQuery("SELECT site_id FROM hosted_sites_icons")).toEqual([]);
  });
});
