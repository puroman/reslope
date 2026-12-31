import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { rbacQuery as sql } from "@/lib/db";
import { createShare } from "@/lib/db-shares";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { setMainLink } from "@/lib/main-link";
import { createSite, forkSite, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { hashToken } from "@/lib/share";
import { getStorage } from "@/lib/storage";
import type { Site } from "@/lib/types";
import { routes } from "../apps/api/src/http/listener";
import { configureLogin, personalToken, request, signIn, workspace, type Credentials } from "./fixtures/administration";
import { testAudit } from "./helpers";

workspace("directory");
beforeEach(() => { configureLogin(); vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private"); });

const app = routes("", new AbortController().signal);
type Person = Awaited<ReturnType<typeof signIn>>;
const square = (color: string, size = "width='64' height='64'") => `<svg xmlns='http://www.w3.org/2000/svg' ${size}><rect width='100%' height='100%' fill='${color}'/></svg>`;
const files = (icon: string | Uint8Array | null, name = "icon.svg") => Object.entries({
  "index.html": "<h1>Board</h1>", ...(icon !== null && { [name]: icon, "reslope.json": JSON.stringify({ icon: name }) }),
}).map(([relpath, bytes]) => ({ relpath, bytes: Buffer.from(bytes) }));

const publish = (owner: Person, icon: string | Uint8Array | null, name?: string) =>
  createSite({ mode: "folder", files: files(icon, name), title: "Board" }, { ownerId: owner.id });
const replace = async ({ slug }: Site, icon: string | null) =>
  (await replaceSiteContent(slug, { mode: "folder", files: files(icon) }, testAudit()) as Awaited<ReturnType<typeof createSite>>).version.id;
const get = (headers: Credentials, slug: string, v?: string, query = "") => app.request(request(`/api/icons/${slug}?${v ? "v=" + v : ""}${query}`, headers));
async function versionIn(who: Person, slug: string, scope = "feed") {
  const answer = await (await app.request(request("/api/v1/feed?scope=" + scope, who.headers))).json();
  return answer.sites.find((site: Site) => site.slug === slug)?.iconVersion;
}
async function color(response: Response) {
  expect(response.status).toBe(200);
  const { data, info } = await sharp(await response.arrayBuffer()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const middle = (info.width * (info.height / 2) + info.width / 2) * 4;
  return [...data.subarray(middle, middle + 4)];
}
const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255];

async function expectNothing(response: Response) {
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("");
}

describe("the picture", () => {
  it.each(["svg", "png", "webp", "jpeg"] as const)("is a PNG of the same size for a %s file", async format => {
    const owner = await signIn(), svg = Buffer.from(square("red", "width='300' height='150'"));
    const file = format === "svg" ? svg : await sharp(svg).toFormat(format, { quality: 100 }).toBuffer();
    const { site, version } = await publish(owner, file, "img/icon." + format);
    const answer = await get(owner.headers, site.slug, version.id);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      "content-type": "image/png", "cache-control": "private, max-age=31536000, immutable", vary: "Cookie, Authorization",
      "x-icon-version": version.id, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
    });
    const bytes = Buffer.from(await answer.arrayBuffer());
    expect(bytes.length).toBeLessThanOrEqual(65536);
    expect(await sharp(bytes).metadata()).toMatchObject({ format: "png", width: 128, height: 128, hasAlpha: true });
    const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
  });

  it("keeps nothing of the markup, and loads no other file", async () => {
    const directory = mkdtempSync(join(tmpdir(), "icon-")), secret = join(directory, "secret.png");
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(secret, await sharp(Buffer.from(square("blue"))).png().toBuffer());
    const owner = await signIn();
    const { site, version } = await publish(owner, `<!DOCTYPE svg [<!ENTITY e SYSTEM "${pathToFileURL(secret)}">]>
      <svg xmlns='http://www.w3.org/2000/svg' xmlns:x='http://www.w3.org/1999/xlink' width='64' height='64' onload='steal()'>
      <script>steal()</script><rect width='64' height='64' fill='red'/>
      <image width='64' height='64' x:href='${pathToFileURL(secret)}'/><image width='64' height='64' href='${secret}'/>
      <foreignObject width='64' height='64'><p>steal()</p></foreignObject></svg>`);
    const answer = await get(owner.headers, site.slug, version.id);
    expect(await answer.clone().text()).not.toContain("steal");
    expect(await color(answer)).toEqual(RED);
  });

  it.each([
    ["empty", "<svg xmlns='http://www.w3.org/2000/svg'/>", undefined],
    ["broken", "<svg", undefined],
    ["a web page with the name of a picture", "<h1>Hello</h1>", "icon.png"],
    ["larger than the limit in pixels", square("red", "width='9000' height='9000'"), undefined],
    ["larger than 2 MB", square("red") + " ".repeat(2 * 1024 * 1024), undefined],
    ["of another format", Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"), "icon.png"],
  ])("is missing for a file that is %s, and the artifact is published", async (_, file, name) => {
    const owner = await signIn(), { site, version } = await publish(owner, file, name);
    await expectNothing(await get(owner.headers, site.slug, version.id));
  });
});

describe("the version", () => {
  it("is new when the artifact changes, and gone without an icon", async () => {
    const owner = await signIn(), { site, version } = await publish(owner, square("red"));
    expect(await versionIn(owner, site.slug)).toBe(version.id);
    const second = await replace(site, square("blue"));
    expect(await versionIn(owner, site.slug)).toBe(second);
    expect(await color(await get(owner.headers, site.slug, second))).toEqual(BLUE);
    expect(await color(await get(owner.headers, site.slug, version.id))).toEqual(RED);
    const third = await replace(site, null);
    expect(await versionIn(owner, site.slug)).toBeUndefined();
    await expectNothing(await get(owner.headers, site.slug, third));
    const { version: restored } = (await rollbackTo(site.slug, version.id, testAudit()))!;
    expect(await versionIn(owner, site.slug)).toBe(restored.id);
    const copy = (await forkSite(site.slug, { ownerId: owner.id }))!;
    expect(await color(await get(owner.headers, copy.site.slug, copy.version.id))).toEqual(RED);
  });

  it("is the official one when the artifact opens on it", async () => {
    const owner = await signIn(), { site, version } = await publish(owner, square("red"));
    const newest = await replace(site, square("blue"));
    const official = (versionId: string) => app.request(request(`/api/v1/artifacts/${site.slug}/official`, owner.headers, "PUT", { versionId }));
    expect((await official(version.id)).status).toBe(200);
    expect(await versionIn(owner, site.slug)).toBe(version.id);
    await app.request(request("/api/v1/me/pins/" + site.slug, owner.headers, "PUT"));
    expect(await versionIn(owner, site.slug, "pinned")).toBe(version.id);
    expect((await official(newest)).status).toBe(200);
    expect(await versionIn(owner, site.slug)).toBe(newest);
    expect((await official(await replace(site, null))).status).toBe(200);
    expect(await versionIn(owner, site.slug)).toBeUndefined();
  });

  it("must be named, and belong to the artifact", async () => {
    const owner = await signIn(), { site } = await publish(owner, square("red")), other = await publish(owner, square("blue"));
    await expectNothing(await get(owner.headers, site.slug));
    await expectNothing(await get(owner.headers, site.slug, "ver_unknown"));
    await expectNothing(await get(owner.headers, site.slug, other.version.id));
    await expectNothing(await get(owner.headers, "unknown", other.version.id));
  });

  it("is tried again a minute after it could not be drawn, and not at every request", async () => {
    const owner = await signIn(), { site, version } = await publish(owner, square("red"));
    // After publishing, the server still reads the files for the search.
    await flushAfterResponseForTests();
    const look = vi.spyOn(getStorage("website"), "sizeOf").mockResolvedValueOnce(null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => { vi.useRealTimers(); look.mockRestore(); });
    await expectNothing(await get(owner.headers, site.slug, version.id));
    vi.advanceTimersByTime(50_000);
    await expectNothing(await get(owner.headers, site.slug, version.id));
    expect(look).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(await color(await get(owner.headers, site.slug, version.id))).toEqual(RED);
    // What was drawn stays.
    const looks = look.mock.calls.length;
    vi.advanceTimersByTime(120_000);
    expect(await color(await get(owner.headers, site.slug, version.id))).toEqual(RED);
    expect(look).toHaveBeenCalledTimes(looks);
  });

  it("does not carry the path of the file, which only readers of the source may see", async () => {
    const owner = await signIn(), { site, version } = await publish(owner, square("red"), "hidden/plan.svg");
    const read = async (path = "") => (await app.request(request(`/api/v1/artifacts/${site.slug}${path}`, owner.headers))).json();
    const answers = [version, (await read()).version, (await read("/versions")).versions];
    for (const answer of answers) expect(JSON.stringify(answer)).toContain(version.id);
    expect(JSON.stringify(answers)).not.toContain("plan.svg");
  });
});

describe("the reader", () => {
  it("without accounts finds the icon of an artifact from this browser and of a public one", async () => {
    vi.stubEnv("RESLOPE_OIDC_ISSUER", "");
    vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
    const publishHere = async (visibility: string, headers: Credentials) => {
      const body = new FormData();
      body.set("mode", "folder"); body.set("visibility", visibility);
      for (const { relpath, bytes } of files(square("red"))) { body.append("files", new File([bytes], relpath.split("/").pop()!)); body.append("paths", relpath); }
      const answer = await app.request(new Request("https://workspace.example/api/v1/artifacts", { method: "POST", headers: { origin: "https://workspace.example", "x-forwarded-proto": "https", ...headers }, body }));
      expect(answer.status, await answer.clone().text()).toBeLessThan(300);
      return { slug: (await answer.json()).slug as string, cookie: answer.headers.get("set-cookie")?.split(";")[0] };
    };
    const { slug, cookie } = await publishHere("private", {});
    const listed = async (headers: Credentials) => (await (await app.request(request("/api/v1/anonymous-feed", headers))).json()).owned.find((site: Site) => site.slug === slug)?.iconVersion;
    const v = await listed({ cookie: cookie! });
    expect(await color(await get({ cookie: cookie! }, slug, v))).toEqual(RED);
    expect(await listed({})).toBeUndefined();
    await expectNothing(await get({}, slug, v));
  });

  it("needs access at the moment of the request, by cookie or token", async () => {
    const owner = await signIn(), reader = await signIn(), { site, version } = await publish(owner, square("red"));
    const token = await personalToken(owner.id);
    expect(await color(await get(token, site.slug, version.id))).toEqual(RED);
    for (const headers of [reader.headers, {}]) await expectNothing(await get(headers, site.slug, version.id));

    const share = (audience: "login" | "private") => setMainLink(sql, site, { audience, comments: false }, { source: "manual", sourceId: null }, { userId: owner.id });
    await share("login");
    expect(await color(await get(reader.headers, site.slug, version.id))).toEqual(RED);
    await share("private");
    await expectNothing(await get(reader.headers, site.slug, version.id));

    await sql("UPDATE sites SET deleted_at=1 WHERE id=$1", [site.id]);
    await expectNothing(await get(token, site.slug, version.id));
  });

  it("with a link to one version does not get the icon of another", async () => {
    const owner = await signIn(), { site, version } = await publish(owner, square("red")), second = await replace(site, square("blue"));
    await createShare({ id: "one", siteId: site.id, tokenHash: hashToken("known"), createdBy: owner.id, policy: "public", versionId: version.id,
      expiresAt: null, passcodeHash: null, label: null, createdAnonId: null });
    expect(await color(await get({}, site.slug, version.id, "&share=known"))).toEqual(RED);
    await expectNothing(await get({}, site.slug, second, "&share=known"));
  });
});
