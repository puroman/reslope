import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare, getSiteViewStats, listSiteOpens, pruneSiteViews, recordSiteOpen } from "@/lib/db-shares";
import { getSite } from "@/lib/db-sites";
import { CRAWLER_UA_RE, logShareView, logSiteOpen } from "@/lib/share";
import type { Session, SiteOpen } from "@/lib/types";
import { pruneViewDetails } from "@/lib/view-retention";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { isolatedSharing } from "./fixtures/sharing";
import { insertSite } from "./fixtures/stored";

const siteId = "site_views_site";
const epoch = 1_700_000_000_000;
const day = 86_400_000;
const halfHour = 1_800_000;
const address = "https://example.test/s/site-views-slug";

isolatePostgres();
isolatedSharing();
beforeEach(() => insertSite({
  id: siteId, title: "Site Views", slug: "site-views-slug", kind: "single", visibility: "public", editToken: "tok",
}));

afterEach(async () => {
  // PostgreSQL keeps the same schema across cases. Deleting the page also removes its shares.
  if (config.dbDriver !== "postgres") return;
  await rbacQuery("DELETE FROM site_views WHERE site_id=$1", [siteId]);
  await rbacQuery("DELETE FROM archived_view_counts WHERE site_id=$1", [siteId]);
  await rbacQuery("DELETE FROM sites WHERE id=$1", [siteId]);
});

function link(id: string, tokenHash: string) {
  return createShare({
    siteId, id, tokenHash, label: null, policy: "public",
    passcodeHash: null, createdBy: null, createdAnonId: null, expiresAt: null,
  });
}

function opening(viewedAt: number, reader: Partial<SiteOpen> = {}): SiteOpen {
  return {
    siteId, viewedAt, userId: null, anonId: null, shareId: null,
    ip: "10.0.0.9", userAgent: "vitest", ...reader,
  };
}

async function record(...events: SiteOpen[]) {
  for (const event of events) await recordSiteOpen(event, 0);
}

it("interleaves share and site visits by time even when they arrive out of order", async () => {
  const share = await link("shr_direct_1", "th-direct-1");
  const viaLink = opening(epoch + 1, { shareId: share.id, anonId: "anon_a", ip: null, userAgent: null });
  const newest = opening(epoch + 2, { anonId: "anon_b", ip: null });
  const oldest = opening(epoch);
  await record(viaLink, newest, oldest);
  expect(await listSiteOpens(siteId, 10)).toEqual([newest, viaLink, oldest]);
  expect(await listSiteOpens(siteId, 2)).toEqual([newest, viaLink]);
});

it("returns only the requested number of direct visits, most recent first", async () => {
  await record(opening(epoch), opening(epoch + 1), opening(epoch + 2));
  expect((await listSiteOpens(siteId, 2)).map(row => row.viewedAt)).toEqual([epoch + 2, epoch + 1]);
});

it("defaults to the latest two hundred visits", async () => {
  const events = Array.from({ length: 201 }, (_, index) => opening(epoch + index));
  await record(...events);
  expect(await listSiteOpens(siteId)).toEqual(events.slice(1).reverse());
});

it("remembers the last visit even after both readers leave the reporting window", async () => {
  await record(
    opening(epoch - 30 * day, { anonId: "anon_old", ip: null }),
    opening(epoch - 1, { anonId: "anon_new", ip: null }),
  );
  const lastViewedAt = epoch - 1;
  expect(await getSiteViewStats(siteId, epoch - 7 * day, {})).toEqual({ opens: 1, uniqueViewers: 1, lastViewedAt });
  expect(await getSiteViewStats(siteId, epoch + 1, {})).toEqual({ opens: 0, uniqueViewers: 0, lastViewedAt });
});

it("counts a browser once across routes, an address once and an unidentified open only as traffic", async () => {
  const share = await link("shr_stats_1", "th-stats-1");
  const browser = { anonId: "anon_dual", ip: "5.5.5.5" };
  await record(
    opening(epoch, { ...browser, shareId: share.id, userAgent: null }),
    opening(epoch + 1, browser),
    opening(epoch + 2, { ip: "6.6.6.6" }),
    opening(epoch + 3, { ip: null }),
  );
  expect(await getSiteViewStats(siteId, epoch - 1, {})).toEqual({
    opens: 4, uniqueViewers: 2, lastViewedAt: epoch + 3,
  });
});

it("leaves the guest as the last reader when the owner's account is excluded", async () => {
  const owner = await upsertUser({ authProvider: "test", providerSubject: "owner", displayName: "站长" });
  await record(opening(epoch + 5, { userId: owner.id, ip: null }), opening(epoch, { anonId: "anon_guest", ip: null }));
  const since = epoch - 1;
  expect(await getSiteViewStats(siteId, since, { userIds: [owner.id] })).toEqual({
    opens: 1, uniqueViewers: 1, lastViewedAt: epoch,
  });
  expect(await getSiteViewStats(siteId, since, {})).toEqual({
    opens: 2, uniqueViewers: 2, lastViewedAt: epoch + 5,
  });
});

it("can omit the publishing browser even when its owner has no account", async () => {
  await record(opening(epoch + 3, { anonId: "anon_author", ip: null }), opening(epoch, { anonId: "anon_guest", ip: null }));
  const audience = await getSiteViewStats(siteId, epoch - 1, { anonIds: ["anon_author"] });
  expect(audience).toEqual({ opens: 1, uniqueViewers: 1, lastViewedAt: epoch });
});

it("separates accounts from browsers and keeps the exact half-hour boundary inside one visit", async () => {
  const first = opening(epoch, { userId: "reader", ip: "10.0.0.1" });
  const log = (fields: Partial<SiteOpen>) => recordSiteOpen({ ...first, ...fields }, halfHour);
  await recordSiteOpen(first, halfHour);
  await log({ viewedAt: epoch + halfHour });
  expect(await listSiteOpens(siteId, 100)).toEqual([first]);
  await log({ viewedAt: epoch + halfHour + 1 });
  await log({ userId: "another-reader" });
  await log({ userId: null, anonId: "reader" });
  expect(await listSiteOpens(siteId, 100)).toHaveLength(4);
  expect(await getSiteViewStats(siteId, epoch - 1, {})).toEqual({
    opens: 4, uniqueViewers: 3, lastViewedAt: epoch + halfHour + 1,
  });
});

const peer = "203.0.113.7";
const human = "Mozilla/5.0 (real reader)";
const load = (headers?: Record<string, string>) =>
  new Request(address, { headers: { "x-real-ip": peer, "user-agent": human, ...headers } });

it("two immediate visits from the same browser produce one anonymous record", async () => {
  const page = (await getSite(siteId))!;
  for (let n = 0; n < 2; n++) await logSiteOpen(load(), page, null, "anon_reader");
  expect(await listSiteOpens(siteId, 10)).toMatchObject([{
    anonId: "anon_reader", userId: null, shareId: null, ip: peer, userAgent: human,
  }]);
});

it("records the account instead of the browser when a session is present", async () => {
  const page = (await getSite(siteId))!;
  const account = { userId: "u_owner" } as Session;
  await logSiteOpen(load(), page, account, "anon_reader");
  expect(await listSiteOpens(siteId, 10)).toMatchObject([{ userId: "u_owner", anonId: null }]);
});

it("keeps speculative browser requests out of the visit log", async () => {
  const page = (await getSite(siteId))!;
  const signals: Record<string, string>[] = [
    { "next-router-prefetch": "1" }, { "sec-purpose": "prefetch;prerender" }, { purpose: "prefetch" },
  ];
  for (const headers of signals) {
    await logSiteOpen(load(headers), page, null, "anon_reader");
    expect(await listSiteOpens(siteId, 10), JSON.stringify(headers)).toEqual([]);
  }
});

it("ignores preview agents while accepting mobile and desktop browsers", async () => {
  const page = (await getSite(siteId))!;
  const previews = [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "Lark-Bot/1.0",
  ];
  for (const agent of previews) {
    await logSiteOpen(load({ "user-agent": agent }), page, null, null);
    expect(await listSiteOpens(siteId, 10), agent).toEqual([]);
  }
  for (const agent of ["Mozilla/5.0 (iPhone) Lark/7.30.5 LarkLocale/zh_CN", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15"]) {
    expect(CRAWLER_UA_RE.test(agent), agent).toBe(false);
  }
});

it("ignores both a chat preview and a router prefetch on a shared link", async () => {
  const share = await link("shr_bot", "th-bot");
  await logShareView(load({ "user-agent": "Slackbot-LinkExpanding" }), share, null, "bot");
  expect(await listSiteOpens(siteId, 100)).toEqual([]);
  await logShareView(load({ "next-router-prefetch": "1" }), share, null, "prefetch");
  expect(await listSiteOpens(siteId, 100)).toEqual([]);
});

it("concurrent openings through two URLs represent a single visit to the page", async () => {
  const page = (await getSite(siteId))!;
  const share = await link("shr_atomic", "th-atomic");
  const direct = () => logSiteOpen(load(), page, null, "same-reader");
  const shared = () => logShareView(load(), share, null, "same-reader");
  await Promise.all(Array.from({ length: 6 }, () => [direct(), shared()]).flat());
  expect(await listSiteOpens(siteId, 100)).toHaveLength(1);
});

it("a direct visit at the cutoff and an older share visit both survive cleanup", async () => {
  const share = await link("shr_prune_1", "th-prune-1");
  const shared = opening(epoch - 2, { shareId: share.id, ip: null, userAgent: null });
  const boundary = opening(epoch);
  await record(shared, opening(epoch - 2), opening(epoch - 1), boundary);
  expect(await pruneSiteViews(epoch)).toBe(2);
  expect(await pruneSiteViews(epoch)).toBe(0);
  expect(await listSiteOpens(siteId, 10)).toEqual([boundary, shared]);
});

it("keeps seven full days and disables deletion for unsupported retention settings", async () => {
  const setting = "RESLOPE_VIEW_RETENTION_DAYS";
  for (const value of ["", "abc", "-1", "1", "6", "3651", "7.5"]) {
    vi.stubEnv(setting, value);
    expect(config.viewRetentionDays, value).toBe(0);
  }
  const weekAgo = opening(epoch - 7 * day);
  await record(opening(epoch - 8 * day), weekAgo);
  vi.stubEnv(setting, "0");
  expect(await pruneViewDetails(epoch)).toBe(0);
  vi.stubEnv(setting, "7");
  expect(await pruneViewDetails(epoch)).toBe(1);
  expect(await listSiteOpens(siteId, 10)).toEqual([weekAgo]);
});

it("drains a thousand and one visits in two batches at the default size", async () => {
  const burst = Array.from({ length: 1001 }, (_, n) => opening(epoch - 1, { anonId: "batch-" + n }));
  await record(...burst);
  for (const remaining of [1000, 1, 0]) expect(await pruneSiteViews(epoch)).toBe(remaining);
});
