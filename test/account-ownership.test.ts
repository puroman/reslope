import { afterEach, expect, it, vi } from "vitest";
import { ensureAnonId } from "@/lib/anon";
import { GET as tasks } from "@/lib/application/upload-jobs";
import { GET as available, POST as claim } from "@/lib/application/identity/adopt";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { POST as issueToken } from "@/lib/application/identity/tokens";
import { upsertUser } from "@/lib/db-accounts";
import { getSite } from "@/lib/db-sites";
import { mintSession } from "@/lib/session";
import { createSite } from "@/lib/sites";

afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});
const origin = "https://account.example.org";
async function member(subject: string) {
  const { id } = await upsertUser({ authProvider: "test", providerSubject: subject });
  const { cookie } = await mintSession(new Request(origin), id);
  return { id, cookie: cookie.split(";")[0] };
}

it("refuses a claim confirmed for another member of the same tenant", async () => {
  const first = await member("first"), second = await member("second");
  const browser = ensureAnonId(new Request(origin));
  const { site } = await createSite({ mode: "paste", html: "<p>Mine</p>" }, { anonOwnerId: browser.anonId! });
  const submit = (accountId?: string) => claim(new Request(origin + "/api/v1/me/adopt", {
    method: "POST", headers: { origin, cookie: second.cookie + "; " + browser.cookie!.split(";")[0] },
    body: JSON.stringify({ accountId, tenantId: "init", siteIds: [site.id] }),
  }));
  const stale = await submit(first.id);
  expect((await getSite(site.id))?.ownerId).toBeNull();
  expect(stale.status).toBe(409);
  expect((await submit()).status).toBe(409);
  expect((await submit(second.id)).status).toBe(200);
  expect((await getSite(site.id))?.ownerId).toBe(second.id);
});

it("accepts a personal token without a browser account field", async () => {
  const owner = await member("terminal");
  const response = await issueToken(new Request(origin + "/api/v1/me/tokens", {
    method: "POST", headers: { origin, cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "Terminal" }),
  }));
  expect(response.status).toBe(201);
  const browser = ensureAnonId(new Request(origin));
  const { site } = await createSite({ mode: "paste", html: "<p>Terminal</p>" }, { anonOwnerId: browser.anonId! });
  const result = await claim(new Request(origin + "/api/v1/me/adopt", {
    method: "POST", headers: { authorization: "Bearer " + (await response.json()).token, cookie: browser.cookie!.split(";")[0] },
    body: JSON.stringify({ tenantId: "init" }),
  }));
  expect(result.status).toBe(200);
  expect((await getSite(site.id))?.ownerId).toBe(owner.id);
});

it("keeps a job poll from following another tab into a different account", async () => {
  const first = await member("first"), second = await member("second");
  const poll = (cookie: string, account: string) => tasks(new Request(origin + "/api/v1/uploads/jobs", {
    headers: { cookie, "x-reslope-account": account },
  }));
  expect((await poll(second.cookie, first.id)).status).toBe(409);
  expect((await poll(second.cookie, "anonymous")).status).toBe(409);
  expect((await poll("", first.id)).status).toBe(409);
  expect((await poll(first.cookie, first.id)).status).toBe(200);
  expect((await poll("", "anonymous")).status).toBe(200);
});

it("excludes a taken-down artifact from the claim count and a stale submission", async () => {
  const owner = await member("claimant");
  const browser = ensureAnonId(new Request(origin));
  const headers = { origin, cookie: owner.cookie + "; " + browser.cookie!.split(";")[0] };
  const url = origin + "/api/v1/me/adopt";
  const list = async () => (await (await available(new Request(url, { headers }))).json()).sites;
  const { site } = await createSite({ mode: "paste", html: "<p>Draft</p>" }, { anonOwnerId: browser.anonId! });
  expect(await list()).toHaveLength(1);
  await rbacQuery("UPDATE sites SET taken_down_at=$1 WHERE id=$2", [Date.now(), site.id]);
  expect.soft(await list()).toEqual([]);
  const result = await claim(new Request(url, {
    method: "POST", headers, body: JSON.stringify({ tenantId: "init", accountId: owner.id, siteIds: [site.id] }),
  }));
  expect(await result.json()).toEqual({ adopted: 0, slugs: [] });
  expect(await list()).toEqual([]);
});

it("claims only the displayed IDs that still belong to this browser", async () => {
  const owner = await member("reviewed");
  const browser = ensureAnonId(new Request(origin));
  const headers = { origin, cookie: owner.cookie + "; " + browser.cookie!.split(";")[0] };
  const url = origin + "/api/v1/me/adopt";
  const publish = async (anonOwnerId = browser.anonId!) =>
    (await createSite({ mode: "paste", html: "<p>Draft</p>" }, { anonOwnerId })).site;
  const shown = await publish();
  const listing = await (await available(new Request(url, { headers }))).json();
  expect.soft(listing.sites).toEqual([{ id: shown.id, slug: shown.slug, title: shown.title }]);
  const late = await publish(), foreign = await publish(ensureAnonId(new Request(origin)).anonId!);
  const submit = (siteIds?: unknown) => claim(new Request(url, {
    method: "POST", headers, body: JSON.stringify({ tenantId: "init", accountId: owner.id, siteIds }),
  }));
  const result = await submit([shown.id, shown.id, foreign.id]);
  expect(await result.json()).toEqual({ adopted: 1, slugs: [shown.slug] });
  expect((await getSite(shown.id))?.ownerId).toBe(owner.id);
  for (const ids of [undefined, null, [1], "all"]) expect((await submit(ids)).status).toBe(400);
  for (const ids of [[], [shown.id]]) expect(await (await submit(ids)).json()).toEqual({ adopted: 0, slugs: [] });
  for (const site of [late, foreign]) expect((await getSite(site.id))?.ownerId).toBeNull();
});

it("refuses a claim by somebody who became a guest during the request", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  const { id } = await upsertUser({ authProvider: "test", providerSubject: "leaver", email: "leaver@work.example", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), id), browser = ensureAnonId(new Request(origin));
  const { site } = await createSite({ mode: "paste", html: "<p>Mine</p>" }, { anonOwnerId: browser.anonId! });
  const submit = (late = async () => {}) => {
    const request = new Request(origin + "/api/v1/me/adopt", { method: "POST", headers: { origin, cookie: cookie.split(";")[0] + "; " + browser.cookie!.split(";")[0] } });
    return claim(Object.assign(request, { json: async () => { await late(); return { accountId: id, tenantId: "init", siteIds: [site.id] }; } }));
  };
  expect((await submit(async () => { await rbacQuery("UPDATE users SET guest_since=1 WHERE id=$1", [id]); })).status).toBe(403);
  expect((await getSite(site.id))?.ownerId).toBeNull();
  await rbacQuery("UPDATE users SET guest_since=NULL WHERE id=$1", [id]);
  expect((await submit()).status).toBe(200);
});
