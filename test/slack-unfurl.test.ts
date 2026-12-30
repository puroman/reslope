import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { getDataStore } from "@/lib/data/store";
import { createSite, editSite } from "@/lib/sites";
import { putSitePreview } from "@/lib/site-preview";
import { getThumbnails } from "@/lib/storage";
import { answerLinkShared, slugFromLink, unfurlFor, verifySlackSignature } from "@/lib/slack-unfurl";
import type { Site } from "@/lib/types";

const ORIGIN = "https://artifacts.example.net";
const SECRET = "test-signing-secret";
const events = await import("@/lib/application/slack-events");
const cardImage = await import("@/lib/application/slack-card-image");

const dirs: string[] = [];
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "slack-unfurl-"));
  dirs.push(dir);
  Object.assign(process.env, { RESLOPE_DATA_DIR: dir, RESLOPE_PUBLIC_URL: ORIGIN, RESLOPE_SLACK_SIGNING_SECRET: SECRET, RESLOPE_SLACK_BOT_TOKEN: "xoxb-test", RESLOPE_SLACK_REMINDERS: "on" });
});
afterEach(async () => {
  await closeDbForTests();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  for (const key of ["RESLOPE_DATA_DIR", "RESLOPE_PUBLIC_URL", "RESLOPE_SLACK_SIGNING_SECRET", "RESLOPE_SLACK_BOT_TOKEN", "RESLOPE_SLACK_REMINDERS"]) delete process.env[key];
});

async function publish(audience: "login" | "private" | "passcode" | "public", title = "Coffee report", data = false) {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email: `${createId("u")}@work.example`, emailVerified: true });
  const html = `<html><head><title>${title}</title><meta name="description" content="Cold brew vs hot"></head><body>x</body></html>`;
  const { site, version } = await createSite({ mode: "paste", html, capabilities: data ? { db: { rules: [{ path: "docs/private", read: "owner" }] } } : {} }, { ownerId: user.id });
  await rbacQuery("UPDATE sites SET visibility=$2, title=$3 WHERE id=$1", [site.id, audience === "public" ? "public" : "private", title]);
  await rbacQuery(
    "INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,revision,updated_at) VALUES($1,$2,$3,0,'manual',1,$4) ON CONFLICT(site_id) DO UPDATE SET audience=excluded.audience",
    [site.id, user.id, audience, Date.now()],
  );
  return { site, version };
}
async function withPreview(site: Site, versionId: string) {
  const webp = await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#3366cc" } }).webp().toBuffer();
  const revision = await putSitePreview(site.id, { page: true }, null);
  await getThumbnails().writeThumbnail(site.id, webp, "image/webp");
  await rbacQuery(
    "INSERT INTO site_thumbnails(site_id, version_id, status, content_type, attempts, updated_at, preview_revision) VALUES($1, $2, 'ready', 'image/webp', 0, $3, $4)",
    [site.id, versionId, Date.now(), revision],
  );
  return revision;
}
function signed(body: string, at = Math.floor(Date.now() / 1000), extraHeaders: Record<string, string> = {}) {
  const signature = "v0=" + createHmac("sha256", SECRET).update(`v0:${at}:${body}`).digest("hex");
  return new Request(`${ORIGIN}/api/slack/events`, { method: "POST", body, headers: { ...extraHeaders, "x-slack-request-timestamp": String(at), "x-slack-signature": signature } });
}

it("labels a superseded unfurl and includes only discoverable public replacements", async () => {
  const { site } = await publish("login", "Previous design system");
  const { site: replacement } = await publish("public", "New <design> system");
  await rbacQuery("UPDATE sites SET lifecycle_state='superseded', lifecycle_reason=$1, lifecycle_replacement_id=$2 WHERE id=$3", ["Internal rationale", replacement.id, site.id]);
  const link = `${ORIGIN}/s/${site.slug}`;
  const before = JSON.stringify(await unfurlFor(link, ORIGIN));
  expect(before).toContain("Superseded");
  expect(before).toContain(`${ORIGIN}/s/${replacement.slug}|New &lt;design&gt; system`);
  expect(before).not.toContain("Internal rationale");
  await rbacQuery("UPDATE sites SET visibility='unlisted' WHERE id=$1", [replacement.id]);
  const after = JSON.stringify(await unfurlFor(link, ORIGIN));
  expect(after).toContain("Superseded");
  expect(after).not.toContain(replacement.slug);
});

it("accepts only fresh requests signed with the app's secret", () => {
  const at = String(Math.floor(Date.now() / 1000));
  const good = "v0=" + createHmac("sha256", SECRET).update(`v0:${at}:{}`).digest("hex");
  expect(verifySlackSignature("{}", at, good)).toBe(true);
  expect(verifySlackSignature("{ }", at, good)).toBe(false);
  expect(verifySlackSignature("{}", String(Number(at) - 600), good)).toBe(false);
  expect(verifySlackSignature("{}", at, null)).toBe(false);
});

it("answers Slack's URL check and refuses unsigned or unconfigured requests", async () => {
  const body = JSON.stringify({ type: "url_verification", challenge: "abc" });
  const ok = await events.POST(signed(body));
  expect(await ok.json()).toEqual({ challenge: "abc" });
  expect((await events.POST(new Request(`${ORIGIN}/api/slack/events`, { method: "POST", body }))).status).toBe(401);
  delete process.env.RESLOPE_SLACK_BOT_TOKEN;
  expect((await events.POST(signed(body))).status).toBe(404);
});

it("reads the slug from this server's artifact links only", () => {
  expect(slugFromLink(`${ORIGIN}/s/AbC_12-x`, ORIGIN)).toBe("AbC_12-x");
  expect(slugFromLink(`${ORIGIN}/s/AbC/page.html?x=1`, ORIGIN)).toBe("AbC");
  expect(slugFromLink("https://evil.example/s/AbC", ORIGIN)).toBeNull();
  expect(slugFromLink(`${ORIGIN}/v/token`, ORIGIN)).toBeNull();
});

const postedLink = {
  type: "link_shared" as const,
  channel: "C123",
  message_ts: "1.2",
  is_bot_user_member: true,
  source: "conversations_history",
  links: [{ url: "https://claude.ai/public/artifacts/example" }],
};

it.each([
  "https://claude.ai/public/artifacts/example",
  "https://claude.ai/artifact/example",
  "https://claude.ai/code/artifact/example",
  "https://report.workspace.chatgpt.site/",
  "https://pages.grok.bot/launch-report",
])("asks for an Reslope copy when someone posts %s", async (url) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
  await answerLinkShared({ ...postedLink, links: [{ url }] }, ORIGIN, fetcher);

  expect(fetcher).toHaveBeenCalledOnce();
  const [endpoint, request] = fetcher.mock.calls[0];
  expect(endpoint).toBe("https://slack.com/api/chat.postMessage");
  expect(JSON.parse(String(request?.body))).toEqual({
    channel: "C123",
    thread_ts: "1.2",
    text: `Thanks for sharing! Could you publish a copy in Reslope and drop the new link here? <${ORIGIN}/for-agents|How to publish>`,
    unfurl_links: false,
    unfurl_media: false,
  });
});

it("replies once in the existing thread and ignores Slack's retry", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const body = JSON.stringify({
      type: "event_callback",
      event: {
        ...postedLink,
        thread_ts: "1.1",
        source: undefined, // Enterprise events can omit source.
        links: [...postedLink.links, { url: "https://pages.grok.bot/launch-report" }],
      },
    });
    const at = Math.floor(Date.now() / 1000);
    expect((await events.POST(signed(body, at))).status).toBe(200);
    expect((await events.POST(signed(body, at, { "x-slack-retry-num": "1" }))).status).toBe(200);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ thread_ts: "1.1" });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("skips composer events, refreshes, conversations the bot has not joined, and unrelated links", async () => {
  const fetcher = vi.fn<typeof fetch>();
  for (const event of [
    { ...postedLink, source: "composer" },
    { ...postedLink, channel: "COMPOSER", source: undefined },
    { ...postedLink, is_unfurl_refresh: true },
    { ...postedLink, is_bot_user_member: false },
    { ...postedLink, links: [
      { url: "https://claude.ai/" },
      { url: "https://claude.ai/chat/example" },
      { url: "https://claude.ai/public/artifacts" },
      { url: "https://chatgpt.com/share/example" },
      { url: "https://chatgpt.com/codex/tasks/task_example" },
      { url: "https://chatgpt.site/" },
      { url: "https://chatgpt.site.example/report" },
      { url: "https://pages.grok.bot/" },
      { url: "https://pages.grok.bot/robots.txt" },
    ] },
  ]) {
    await answerLinkShared(event, ORIGIN, fetcher);
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it("unfurls a team artifact with its title and a signed preview image", async () => {
  const { site, version } = await publish("login");
  await withPreview(site, version.id);
  const card = await unfurlFor(`${ORIGIN}/s/${site.slug}`, ORIGIN);
  expect(JSON.stringify(card)).toContain("Coffee report");
  const image = card!.blocks.find(block => block.type === "image") as { image_url: string };
  const url = new URL(image.image_url);
  expect(url.pathname).toBe(`/api/slack/card/${site.slug}`);
  const get = (href: string) => cardImage.GET(new Request(href), { params: Promise.resolve({ slug: site.slug }) });
  const response = await get(url.href);
  expect(response.status).toBe(200);
  expect((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format).toBe("png");
  delete process.env.RESLOPE_SLACK_BOT_TOKEN;
  expect((await get(url.href)).status).toBe(404);
  process.env.RESLOPE_SLACK_BOT_TOKEN = "xoxb-test";
  url.searchParams.set("s", "forged");
  expect((await get(url.href)).status).toBe(404);
});

it("keeps serving an image link after the preview is regenerated, replaced or its signature's expiry passed", async () => {
  const { site, version } = await publish("login");
  const first = await withPreview(site, version.id);
  const card = await unfurlFor(`${ORIGIN}/s/${site.slug}`, ORIGIN);
  const url = new URL((card!.blocks.find(block => block.type === "image") as { image_url: string }).image_url);
  const get = (href: URL) => cardImage.GET(new Request(href), { params: Promise.resolve({ slug: site.slug }) });
  const pixels = async (response: Response) => (await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format;
  const key = `${version.id}.p${first}`, expires = Math.floor(Date.now() / 1000) - 3600;
  const legacy = new URL(url);
  legacy.search = new URLSearchParams({
    k: key, e: String(expires),
    s: createHmac("sha256", SECRET).update(`slack-card-v1|${site.slug}|${key}|${expires}`).digest("base64url"),
  }).toString();
  expect((await get(legacy)).status).toBe(200);
  const forged = new URL(legacy);
  forged.searchParams.set("e", String(expires + 86400 * 365));
  expect((await get(forged)).status).toBe(404);

  async function imageBytes() {
    const response = await get(url);
    expect(response.status).toBe(200);
    return Buffer.from(await response.arrayBuffer());
  }
  const original = await imageBytes();
  const revision = await putSitePreview(site.id, { page: true }, null);
  // While the replacement is still rendering, the signed link falls back to the brand image.
  const waiting = await imageBytes();
  expect(waiting.equals(original)).toBe(false);
  await rbacQuery("UPDATE site_thumbnails SET preview_revision=$2 WHERE site_id=$1", [site.id, revision]);
  expect((await imageBytes()).equals(original)).toBe(true);
  for (const link of [url, legacy]) expect(await pixels(await get(link))).toBe("png");
  await rbacQuery("DELETE FROM site_thumbnails WHERE site_id=$1", [site.id]);
  expect((await imageBytes()).equals(waiting)).toBe(true);
  for (const link of [url, legacy]) {
    const response = await get(link);
    expect(response.status).toBe(200);
    expect(await pixels(response)).toBe("png");
  }
  await rbacQuery("UPDATE sites SET deleted_at=$1 WHERE id=$2", [Date.now(), site.id]);
  expect((await get(url)).status).toBe(404);
});

it("only serves a signed older Official preview while that version is public and Official", async () => {
  const { site, version } = await publish("public");
  await editSite(site.slug, { content: "<h1>Newer work</h1>" }, {
    actor: { kind: "user", userId: site.ownerId, anonId: null }, method: "api", ip: null, userAgent: null,
  });
  await rbacQuery("UPDATE sites SET official_version_id=$1 WHERE id=$2", [version.id, site.id]);
  await withPreview(site, version.id);
  const card = await unfurlFor(`${ORIGIN}/s/${site.slug}?version=${version.id}`, ORIGIN);
  const image = card?.blocks.find(block => block.type === "image") as { image_url: string } | undefined;
  expect(image).toBeDefined();
  const url = new URL(image!.image_url);
  expect(url.searchParams.get("v")).toBe(version.id);
  const get = (href: URL) => cardImage.GET(new Request(href), { params: Promise.resolve({ slug: site.slug }) });
  expect((await get(url)).status).toBe(200);
  const tampered = new URL(url);
  tampered.searchParams.delete("v");
  expect((await get(tampered)).status).toBe(404);
  await rbacQuery("UPDATE sites SET official_version_id=NULL WHERE id=$1", [site.id]);
  expect((await get(url)).status).toBe(404);
});

it("never unfurls private or passcode artifacts", async () => {
  for (const audience of ["private", "passcode"] as const) {
    const { site, version } = await publish(audience, "Board pack");
    await withPreview(site, version.id);
    expect(await unfurlFor(`${ORIGIN}/s/${site.slug}`, ORIGIN)).toBeNull();
  }
});

it("calls chat.unfurl for the team links in a message and skips the rest", async () => {
  const team = await publish("login");
  const secret = await publish("private", "Board pack");
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true });
  }) as unknown as typeof fetch;
  await answerLinkShared({
    type: "link_shared", channel: "C1", message_ts: "1.2",
    links: [{ url: `${ORIGIN}/s/${team.site.slug}` }, { url: `${ORIGIN}/s/${secret.site.slug}` }],
  }, ORIGIN, fetcher);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://slack.com/api/chat.unfurl");
  expect(calls[0].body).toMatchObject({ channel: "C1", ts: "1.2" });
  expect(Object.keys(calls[0].body.unfurls as object)).toEqual([`${ORIGIN}/s/${team.site.slug}`]);
  expect(JSON.stringify(calls[0].body)).not.toContain("Board pack");
});

it("falls back to an English reminder alongside an Reslope preview", async () => {
  const { site } = await publish("login");
  const url = `${ORIGIN}/s/${site.slug}`;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ ok: true }));
  await answerLinkShared({
    ...postedLink,
    user_locale: "zh-CN",
    links: [...postedLink.links, { url }],
  }, ORIGIN, fetcher);

  const calls = new Map(fetcher.mock.calls.map(([endpoint, request]) => [endpoint, JSON.parse(String(request?.body))]));
  expect(calls.get("https://slack.com/api/chat.postMessage").text).toContain("Thanks for sharing");
  expect(Object.keys(calls.get("https://slack.com/api/chat.unfurl").unfurls)).toEqual([url]);
});

it("unfurls team artifacts only from the workspace's organization, and none from a disabled one", async () => {
  const { site, version } = await publish("login");
  await withPreview(site, version.id);
  const link = `${ORIGIN}/s/${site.slug}`;
  const card = await unfurlFor(link, ORIGIN);
  const image = (card!.blocks.find(block => block.type === "image") as { image_url: string }).image_url;
  const getImage = () => cardImage.GET(new Request(image), { params: Promise.resolve({ slug: site.slug }) });

  process.env.RESLOPE_SLACK_TENANT_ID = "other-org";
  expect(await unfurlFor(link, ORIGIN)).toBeNull();
  expect((await getImage()).status).toBe(404);
  delete process.env.RESLOPE_SLACK_TENANT_ID;

  await rbacQuery("UPDATE tenants SET disabled_at=$1 WHERE id=$2", [Date.now(), site.tenantId]);
  expect(await unfurlFor(link, ORIGIN)).toBeNull();
  expect((await getImage()).status).toBe(404);
});

it("adds data time only when newer and readable by every Slack recipient", async () => {
  const team = await publish("login", "Team live report", true);
  const open = await publish("public", "Public live report", true);
  const unfurl = (site: Site, suffix = "") => unfurlFor(`${ORIGIN}/s/${site.slug}${suffix}`, ORIGIN);
  const stamp = async (site: Site, suffix = "") => (await unfurl(site, suffix))?.blocks.find(block => block.type === "context");
  const write = (site: Site, path: string) => getDataStore().write(site.id, { writes: [{ action: "set", path, data: { value: 1 } }] });
  expect(await stamp(open.site)).toBeUndefined();
  await write(team.site, "docs/public");
  expect(await unfurl(team.site)).not.toBeNull();
  expect(await stamp(team.site)).toBeUndefined();
  await write(open.site, "docs/private");
  await write(open.site, "data/users/u_owner/private");
  expect(await stamp(open.site)).toBeUndefined();
  await write(open.site, "docs/public");
  const visible = await stamp(open.site);
  expect(visible).toMatchObject({ elements: [{ text: expect.stringMatching(/Live data.*Beta.*Data updated.*<!date\^/) }] });
  expect(await stamp(open.site, "?lang=zh-CN")).toMatchObject({ elements: [{ text: expect.stringContaining("Live data") }] });
  const visibleCard = await unfurl(open.site);
  await write(open.site, "docs/private");
  expect(await unfurl(open.site)).toEqual(visibleCard);
  expect(await stamp(open.site, `?version=${open.version.id}`)).toBeUndefined();
  await withPreview(open.site, open.version.id);
  const image = (await unfurl(open.site))!.blocks.find(block => block.type === "image");
  expect(image).toMatchObject({ image_url: ORIGIN + "/brand/social.png" });
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "Sample Library");
  try {
    expect((await unfurl(open.site))!.blocks.find(block => block.type === "image")).toMatchObject({ image_url: ORIGIN + "/icon.png" });
  } finally { vi.unstubAllEnvs(); }
  await editSite(open.site.slug, { content: "<p>New content</p>", capabilities: { db: {} } }, {
    actor: { kind: "user", userId: open.site.ownerId, anonId: null }, method: "api", ip: null, userAgent: null,
  });
  expect(await stamp(open.site)).toBeUndefined();
});
