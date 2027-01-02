import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shareName } from "@/lib/hosted-sites/shares";
import { __resetCertificatesForTests, hostedSiteReader } from "@/lib/hosted-site-reader";
import { rbacQuery } from "@/lib/db";
import { __setShareCertificateForTests } from "@/lib/site-shares";
import { createSite } from "@/lib/sites";
import { account, AGENT_SCOPES, audited, call, grant, liveSite, manager, notices, sitesOff, sitesOn, visitor, type Account } from "./fixtures/sites-api";

const DOMAIN = "shares.example.net";
const certificate = (names = ["*." + DOMAIN, DOMAIN]) => ({ issuer: "Test", names, validFrom: new Date(0).toISOString(), validUntil: new Date(Date.now() + 86_400_000).toISOString(), trusted: true });
beforeEach(() => { sitesOn({ RESLOPE_PUBLIC_SHARE_DOMAIN: DOMAIN }); __setShareCertificateForTests(certificate()); });
afterEach(async () => { vi.useRealTimers(); __setShareCertificateForTests(undefined); __resetCertificatesForTests(); await sitesOff(); });

const PAGE = "<!doctype html><title>Page</title><h1>Shared</h1><script>document.title='ran'</script>";
async function page(owner: Account, files: [string, string][] = [["index.html", PAGE], ["about/index.html", "<h1>About</h1>"], ["logo.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>"], ["feed.xml", "<a/>"], ["reslope.json", "{}"]]) {
  const { site, version } = await createSite(files.length === 1 ? { mode: "paste", html: files[0][1] } : { mode: "folder", files: files.map(([relpath, text]) => ({ relpath, bytes: Buffer.from(text) })) }, { ownerId: owner.id });
  await rbacQuery("UPDATE sites SET visibility='public',draft=FALSE,official_version_id=$2,official_revision=1 WHERE id=$1", [site.id, version.id]);
  return { id: site.id, slug: site.slug, version: version.id, at: `/api/v1/artifacts/${site.slug}` };
}
type Shared = Awaited<ReturnType<typeof page>>;
const agent = async (owner: Account, { slug }: Shared, scopes = AGENT_SCOPES) => (await grant(await manager(owner), { scopes, artifacts: [slug] })).token;
async function open(by: string | Account, site: Shared, input: object = {}) {
  const answer = await call(by, "POST", site.at + "/public-shares", { version: site.version, ...input });
  return { ...answer, host: answer.json?.share?.hostname as string, name: answer.json?.share?.share as string };
}
const reader = async (path: string, cookie?: string) => (await call(null, "GET", path, undefined, cookie ? { cookie } : {})).json;

describe("a page on the share domain", () => {
  it("is off until its owner names the exact version, and then has an address of its own", async () => {
    const owner = await account(), site = await page(owner), token = await agent(owner, site), get = visitor();
    expect(await reader(site.at + "?view=metadata&controls=reader")).not.toHaveProperty("publicAddress");
    for (const by of [await agent(owner, site, ["sites:write", "sites:publish", "sites:bind"]), await account()]) expect([403, 404]).toContain((await open(by, site)).status);
    expect((await open(token, { ...site, version: "ver_other" })).json.code).toBe("version_mismatch");

    const { status, host, name, json } = await open(token, site);
    expect(status).toBe(200);
    expect(host).toMatch(/^[a-z2-7]{26}\.shares\.example\.net$/);
    expect(json.warnings).toEqual([]);
    const shown = await get(host + "/");
    expect([shown.status, shown.text]).toEqual([200, PAGE]);
    expect(Object.fromEntries(shown.headers)).toMatchObject({ "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "cache-control": "public, max-age=0, no-cache" });
    expect(shown.headers.get("content-security-policy")).toContain("worker-src 'none'");
    expect(shown.headers.has("x-robots-tag")).toBe(false);
    expect(shown.headers.has("set-cookie")).toBe(false);
    expect((await get(host + "/about")).headers.get("location")).toBe("/about/");
    expect((await get(host + "/about/")).text).toContain("About");
    for (const path of ["/reslope.json", "/api/v1/auth/me", "/mcp", "/s/" + site.slug, "/../x", "/none"]) expect((await get(host + path)).status, path).toBe(404);
    expect((await open(token, site)).name).toBe(name);
    // The same request again changes nothing. It is in the audit log, but nobody gets a second notice.
    expect((await notices(owner)).filter(notice => notice.includes(host)).length).toBe(1);
    expect((await audited("share_enable")).length).toBe(2);

    // Visitors without an account leave the reader. Everybody else stays with its comments and versions.
    expect((await reader(site.at + "?view=metadata&controls=reader")).publicAddress).toBe(`https://${host}/`);
    expect(await reader(site.at + "?view=metadata&controls=reader", owner.cookie)).not.toHaveProperty("publicAddress");
  });

  it("sends pictures with scripts and other risky files so that they cannot run", async () => {
    const owner = await account(), site = await page(owner), { host } = await open(await agent(owner, site), site), get = visitor();
    const picture = await get(host + "/logo.svg", { "sec-fetch-dest": "image" }), alone = await get(host + "/logo.svg", { "sec-fetch-dest": "document" });
    expect(picture.headers.get("content-disposition")).toBeNull();
    expect(picture.headers.get("content-security-policy")).toMatch(/^default-src 'none';.*sandbox/);
    expect([alone.headers.get("content-disposition"), alone.headers.get("vary")]).toEqual(["attachment", "Sec-Fetch-Dest"]);
    const xml = await get(host + "/feed.xml");
    expect([xml.headers.get("content-type"), xml.headers.get("content-disposition")]).toEqual(["application/octet-stream", "attachment"]);
  });

  it("ends with its conditions from the next request, and its address never comes back", async () => {
    const owner = await account(), site = await page(owner), token = await agent(owner, site), get = visitor(), first = await open(token, site);
    const seen = async (host: string) => (await get(host + "/")).status;
    expect(await seen(first.host)).toBe(200);
    for (const [off, on] of [["visibility='private'", "visibility='unlisted'"], ["taken_down_at=5", "taken_down_at=NULL"], ["deleted_at=5", "deleted_at=NULL"]]) {
      await rbacQuery(`UPDATE sites SET ${off} WHERE id=$1`, [site.id]);
      expect(await seen(first.host), off).toBe(404);
      await rbacQuery(`UPDATE sites SET ${on} WHERE id=$1`, [site.id]);
      expect(await seen(first.host), on).toBe(200);
    }
    // Anybody with the link, but not listed: no search engine.
    expect((await get(first.host + "/")).headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect((await call(token, "DELETE", `${site.at}/public-shares/${first.host}`)).json).toEqual({ share: first.name, closed: true });
    const gone = await get(first.host + "/");
    expect([gone.status, gone.headers.get("cache-control"), gone.headers.get("x-robots-tag")]).toEqual([404, "no-store", "noindex"]);
    expect(await reader(site.at + "?view=metadata&controls=reader")).not.toHaveProperty("publicAddress");
    const second = await open(token, site);
    expect(second.name).not.toBe(first.name);
    expect([await seen(second.host), await seen(first.host)]).toEqual([200, 404]);
    await rbacQuery("DELETE FROM sites WHERE id=$1", [site.id]);
    expect(await seen(second.host)).toBe(404);
    expect((await rbacQuery("SELECT id FROM hosted_sites_shares")).length).toBe(2);
  });

  it("follows the official version of the main link, and leaves it to people who may publish", async () => {
    const owner = await account(), { slug, version, token, at } = await liveSite(owner, { "public/index.html": "<title>One</title><h1>One</h1>" }), get = visitor(), site = { slug, version, at, id: "" };
    const { host } = await open(token, site);
    const first = await get(host + "/");
    expect(first.text).toContain('<link rel="canonical" href="https://www.example.dev/">');
    expect(first.headers.get("referrer-policy")).toBe("no-referrer");
    const next = await call(token, "POST", at + "/site/versions", { files: { "public/index.html": "<h1>Two</h1>" } });
    expect(next.status, next.text).toBe(200);
    expect((await get(host + "/")).text).toContain("One");
    await call(token, "POST", at + "/site/publish", { version: next.json.version });
    expect((await get(host + "/")).text).toContain("Two");
  });

  it("never gets a certificate of its own, and stays closed without the one for all", async () => {
    const owner = await account(), site = await page(owner), token = await agent(owner, site), { host } = await open(token, site);
    for (const name of [host, DOMAIN, "www." + DOMAIN]) expect(await hostedSiteReader.allowCertificate(name), name).toBe(false);
    for (const wrong of [null, certificate([host]), { ...certificate(), trusted: false }, { ...certificate(), validUntil: new Date(1).toISOString() }]) {
      __setShareCertificateForTests(wrong);
      expect((await open(token, site)).json.code).toBe("share_domain_not_ready");
      expect(await reader(site.at + "?view=metadata&controls=reader")).not.toHaveProperty("publicAddress");
    }
  });

  it("has a first page for the domain, and nothing at an unknown name", async () => {
    const get = visitor();
    expect((await get(DOMAIN + "/")).text).toContain("https://reslope.dev/");
    expect((await get("www." + DOMAIN + "/")).status).toBe(200);
    for (const address of [DOMAIN + "/x", `${"a".repeat(26)}.${DOMAIN}/`, `a.b.${DOMAIN}/`]) expect((await get(address)).status, address).toBe(404);
  });

  it("names a share with 128 random bits or more", () => {
    expect(shareName(new Uint8Array(17))).toBe("a".repeat(26));
    expect(shareName(new Uint8Array(17).fill(255))).toBe("7".repeat(26));
    expect(new Set([0, 1, 2, 16].map(at => shareName(new Uint8Array(17).map((_, index) => index === at ? 128 : 0)))).size).toBe(4);
    expect(() => shareName(new Uint8Array(16))).toThrow();
  });
});

describe("a link of its own", () => {
  it("shows the version that it is fixed to, and another version needs a new decision", async () => {
    const owner = await account(), { slug, version, token, at } = await liveSite(owner, { "public/index.html": "<h1>One</h1>" }), get = visitor(), site = { slug, version, at, id: "" };
    const made = await call(token, "POST", at + "/public-links", { version, mode: "comment", label: "For the press" });
    expect(made.status, made.text).toBe(200);
    const { link, url } = made.json.link, key = url.split("/v/")[1];
    const { host } = await open(token, site, { link });
    const shown = await get(host + "/");
    expect(shown.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    // The bar is the only thing that the server adds, and it works without a script.
    expect(shown.text).toContain(`<a href="${url}?comments=all" rel="noopener">Comments are on Reslope</a><form method="dialog">`);
    expect(shown.headers.get("content-security-policy")).toMatch(/style-src 'self' 'sha256-/);
    expect((await get(host + "/?thread=th_1")).headers.get("location")).toBe(`${url}?comments=all&thread=th_1`);
    expect((await reader("/api/v1/browser/shares/" + key) ?? {}).publicAddress ?? (await reader("/api/v1/shares/" + key)).publicAddress).toBe(`https://${host}/`);

    const next = (await call(token, "POST", at + "/site/versions", { files: { "public/index.html": "<h1>Two</h1>" } })).json.version;
    expect((await call(token, "PATCH", `${at}/public-links/${link}`, { version: next })).json.link).toMatchObject({ version: next, public: null });
    expect((await get(host + "/")).status).toBe(404);
    await call(token, "PATCH", `${at}/public-links/${link}`, { version });
    expect((await get(host + "/")).status).toBe(404);
    const again = await open(token, site, { link });
    expect(again.host).not.toBe(host);
    expect((await get(again.host + "/")).text).toContain("One");

    const list = (await call(token, "GET", at + "/public-shares")).json;
    expect(list).toMatchObject({ domain: DOMAIN, links: [{ main: true, public: null }, { link, label: "For the press", public: { hostname: again.host, serving: true } }] });
    expect((await call(token, "DELETE", `${at}/public-links/${link}`)).json).toEqual({ link, revoked: true });
    expect((await get(again.host + "/")).status).toBe(404);
  });

  it("does not show a field that was made private since", async () => {
    const files = (open: string[]) => ({
      "reslope.site.json": JSON.stringify({ schemaVersion: 1, collections: { posts: { public: true, publicFields: ["slug", ...open], json: "/posts.json", fields: { slug: { type: "slug", required: true }, title: { type: "string" }, phone: { type: "string" } } } } }),
      "public/index.html": "<h1>Home</h1>",
    });
    const { slug, version, token, at, host: main, ask } = await liveSite(await account(), files(["title", "phone"])), get = visitor(), site = { slug, version, at, id: "" };
    await ask("POST", at + "/records/posts", { id: "a", data: { slug: "a", title: "A", phone: "555-0100" }, publish: true });
    const made = await call(token, "POST", at + "/public-links", { version }), { host } = await open(token, site, { link: made.json.link.link });
    expect((await get(host + "/posts.json")).text).toContain("555-0100");
    const { version: next } = await ask("POST", at + "/site/versions", { files: files(["title"]) });
    await ask("POST", at + "/site/publish", { version: next });
    for (const where of [host, main]) {
      const { text } = await get(where + "/posts.json");
      expect(text).toContain('"title":"A"');
      expect(text).not.toContain("555-0100");
    }
  });

  it("closes when the person changes it in the app, and when it ends", async () => {
    const owner = await account(), site = await page(owner), token = await agent(owner, site), get = visitor();
    const fixed = async () => (await call(token, "POST", site.at + "/public-links", { version: site.version, expiresInDays: 7 })).json.link.link as string;
    const [one, two] = [await fixed(), await fixed()], [first, second] = [await open(token, site, { link: one }), await open(token, site, { link: two })];
    expect((await get(first.host + "/")).status).toBe(200);
    const changed = await call(owner, "PATCH", `/api/v1/artifacts/${site.slug}/shares/${one}`, { versionId: null });
    expect(changed.status, changed.text).toBe(200);
    expect((await get(first.host + "/")).status).toBe(404);
    expect((await open(token, site, { link: one })).json.code).toBe("not_fixed");
    await rbacQuery("UPDATE site_shares SET expires_at=5 WHERE id=$1", [two]);
    expect((await get(second.host + "/")).status).toBe(404);
  });

  it("needs a page, a public audience and an approval where the site asks for one", async () => {
    const owner = await account(), site = await page(owner), token = await agent(owner, site);
    await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
    expect((await open(token, site)).json.code).toBe("not_public");
    await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [site.id]);
    await rbacQuery("UPDATE versions SET entry='report.pdf' WHERE id=$1", [site.version]);
    expect((await open(token, site)).json.code).toBe("not_a_page");
    await rbacQuery("UPDATE versions SET entry='index.html' WHERE id=$1", [site.version]);
    await call(await manager(owner), "PUT", site.at + "/site-policy", { require_review: true });
    expect((await open(token, site)).json.code).toBe("review_required");
  });
});
