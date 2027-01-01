import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { __resetStorageForTests, getThumbnails } from "@/lib/storage";
import { createShareToken, hashPasscode, hashToken } from "@/lib/share";
import { isLinkPreviewBot } from "@reslope/contracts/brand-card";
import type { SharePolicy, Site } from "@/lib/types";

const ORIGIN = "https://artifacts.example.net";
const siteImage = await import("@/lib/application/public-card");
const shareImage = await import("@/lib/application/share-link-card-image");

const SLACKBOT = "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)";
const FACEBOOK = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const dirs: string[] = [];
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "link-card-"));
  dirs.push(dir);
  process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_PUBLIC_URL = ORIGIN;
  process.env.RESLOPE_DEFAULT_VISIBILITY = "public";
});
afterEach(async () => {
  await closeDbForTests();
  __resetStorageForTests();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  for (const key of ["RESLOPE_DATA_DIR", "RESLOPE_PUBLIC_URL", "RESLOPE_DEFAULT_VISIBILITY"]) delete process.env[key];
});

const SECRET_TITLE = "Board pack: Q4 layoffs";
const SECRET_DESCRIPTION = "Draft list of roles to cut";
const HTML = `<html><head><title>${SECRET_TITLE}</title><meta name="description" content="${SECRET_DESCRIPTION}"></head><body><h1>x</h1></body></html>`;

async function owner() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email: `${createId("u")}@work.example`, emailVerified: true });
  const { cookie } = await mintSession(new Request(`${ORIGIN}/`, { headers: { "x-forwarded-proto": "https" } }), user.id);
  return { id: user.id, cookie: cookie.split(";")[0] };
}
async function publish(opts: { ownerId?: string; visibility?: "public" | "unlisted" | "private" } = {}) {
  const { site, version } = await createSite({ mode: "paste", html: HTML }, opts.ownerId ? { ownerId: opts.ownerId } : {});
  if (opts.visibility) await rbacQuery("UPDATE sites SET visibility=$1 WHERE id=$2", [opts.visibility, site.id]);
  return { site, version };
}
async function withPreview(site: Site, versionId: string) {
  const webp = await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#3366cc" } }).webp().toBuffer();
  await getThumbnails().writeThumbnail(site.id, webp, "image/webp");
  await rbacQuery(
    "INSERT INTO site_thumbnails(site_id, version_id, status, content_type, attempts, updated_at, preview_revision) VALUES($1, $2, 'ready', 'image/webp', 0, $3, 0)",
    [site.id, versionId, Date.now()],
  );
}
async function shareOf(site: Site, policy: SharePolicy) {
  const token = createShareToken();
  await createShare({
    id: createId("shr"), siteId: site.id, tokenHash: hashToken(token), policy,
    passcodeHash: policy === "passcode" ? hashPasscode("ABC234") : null,
    label: null, createdBy: null, createdAnonId: null, expiresAt: null,
  });
  return token;
}
const getSiteImage = (slug: string, cookie?: string) =>
  siteImage.GET(new Request(`${ORIGIN}/s/${slug}/og-image.png`, { headers: cookie ? { cookie } : {} }), { params: Promise.resolve({ slug }) });
const getShareImage = (token: string) => shareImage.GET(new Request(`${ORIGIN}/v/${token}/og-image.png`), { params: Promise.resolve({ token }) });


it("serves the public artifact's real preview image", async () => {
  const { site, version } = await publish();
  expect((await getSiteImage(site.slug)).status).toBe(404);
  await withPreview(site, version.id);
  const response = await getSiteImage(site.slug);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  const image = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  expect([image.format, image.width, image.height]).toEqual(["png", 1200, 630]);
});

it("never serves a private artifact's card to the anonymous previewer or through an owner's cookie", async () => {
  const account = await owner();
  const { site, version } = await publish({ ownerId: account.id, visibility: "private" });
  await withPreview(site, version.id);
  expect((await getSiteImage(site.slug)).status).toBe(404);
  expect((await getSiteImage(site.slug, account.cookie)).status).toBe(404);
});

it("serves public share card bytes and refuses a passcode share", async () => {
  const { site, version } = await publish();
  await withPreview(site, version.id);
  expect((await getShareImage(await shareOf(site, "public"))).status).toBe(200);
  expect((await getShareImage(await shareOf(site, "passcode"))).status).toBe(404);
});

it("identifies crawler user agents", () => {
  expect(isLinkPreviewBot(SLACKBOT)).toBe(true);
  expect(isLinkPreviewBot(FACEBOOK)).toBe(true);
  expect(isLinkPreviewBot(CHROME)).toBe(false);
});

it("returns the same data-free brand card from site, share and signed Slack image endpoints", async () => {
  const { composeCardImage } = await import("@/lib/share-card-image");
  const { GET: getSlackCard } = await import("@/lib/application/slack-card-image");
  const { signedCardImageUrl } = await import("@/lib/slack-unfurl");
  const { site, version } = await publish();
  const token = await shareOf(site, "public");
  await withPreview(site, version.id);
  const storage = getThumbnails();
  await storage.writeThumbnail(site.id, await storage.readThumbnail(site.id), "image/webp", true);
  await rbacQuery("UPDATE site_thumbnails SET data_digest='data', data_snapshot='0:' WHERE site_id=$1", [site.id]);

  const expected = await composeCardImage();
  const fetchImage = vi.spyOn(storage, "readThumbnail");
  vi.stubEnv("RESLOPE_SLACK_SIGNING_SECRET", "thumbnail-fixture");
  vi.stubEnv("RESLOPE_SLACK_BOT_TOKEN", "fixture");
  const slackUrl = signedCardImageUrl(ORIGIN, site.slug);
  try {
    for (const snapshot of ["0:", "removed"]) {
      await rbacQuery("UPDATE site_thumbnails SET data_snapshot=$2 WHERE site_id=$1", [site.id, snapshot]);
      for (const response of [
        await getSiteImage(site.slug),
        await getShareImage(token),
        await getSlackCard(new Request(slackUrl), { params: Promise.resolve({ slug: site.slug }) }),
      ]) {
        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(Buffer.from(await response.arrayBuffer())).toEqual(expected);
      }
    }
    expect(fetchImage).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    fetchImage.mockRestore();
  }
});
