import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@/lib/auth";
import * as commits from "@/lib/authorized-commit";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import * as links from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { canReadSite, hashPasscode, hashToken, resolveShareAccess } from "@/lib/share";
import { createSite, getSiteView } from "@/lib/sites";
import * as collection from "@/lib/application/shares";
import * as item from "@/lib/application/share-item";
import * as guests from "@/lib/application/share-grants";
import { POST as copy } from "@/lib/application/fork";
import { POST as submitCode } from "@/lib/application/share-unlock";
import { GET as history } from "@/lib/application/site-views";
import { GET as directory } from "@/lib/application/user-search";
import { isolatedSharing } from "./fixtures/sharing";
import { listGrants, updateSiteVisibility } from "./fixtures/stored";

const origin = "https://sharing.example.org";
isolatedSharing({ RESLOPE_PUBLIC_URL: origin, RESLOPE_OIDC_ISSUER: "https://issuer.example.org",
  RESLOPE_OIDC_CLIENT_ID: "client", RESLOPE_OIDC_CLIENT_SECRET: "secret" });

function request(path: string, cookie = "", method = "GET", body?: unknown) {
  const result = new Request(origin + path, { method, body: JSON.stringify(body),
    headers: { "x-forwarded-proto": "https", "content-type": "application/json" } });
  if (cookie) result.headers.set("cookie", cookie);
  if (method !== "GET") result.headers.set("origin", origin);
  return result;
}
async function login(displayName = "Reader", email = createId("user") + "@example.org") {
  const { id } = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email, emailVerified: true, displayName });
  const session = await mintSession(request("/"), id);
  return { id, displayName, email, cookie: session.cookie.split(";")[0] };
}

const params = <T extends object>(fields: T) => ({ params: Promise.resolve(fields) });
const visit = (token: string, cookie = "", passcodeAttempt?: string) =>
  resolveShareAccess(request("/v/" + token, cookie), token, { passcodeAttempt });
async function reply(response: Promise<Response>, status = 200) {
  const result = await response;
  expect(result.status).toBe(status);
  return result.json();
}

async function publication() {
  const owner = await login("Owner");
  const { site } = await createSite({ mode: "paste", html: "<title>年度报告</title><p>News</p>" }, { ownerId: owner.id });
  const { slug } = site, route = params({ slug }), path = "/api/v1/artifacts/" + slug;
  const index = path + "/shares";
  const list = (cookie = owner.cookie) => collection.GET(request(index, cookie), route);
  const issue = (body: object, cookie = owner.cookie) => collection.POST(request(index, cookie, "POST", body), route);
  async function mint(body: object = {}) {
    const { share, token, url, passcode } = await reply(issue(body), 201);
    return { id: share.id as string, token: token as string, url: url as string, passcode: passcode as string | undefined };
  }
  function manage(shareId: string) {
    const target = params({ slug, shareId }), endpoint = index + "/" + shareId;
    const grant = endpoint + "/grants";
    return {
      patch: (body: object, cookie = owner.cookie) => item.PATCH(request(endpoint, cookie, "PATCH", body), target),
      revoke: () => item.DELETE(request(endpoint, owner.cookie, "DELETE"), target),
      invite: (body: object) => guests.POST(request(grant, owner.cookie, "POST", body), target),
      remove: (key: Record<string, string>) => guests.DELETE(request(grant + "?" + new URLSearchParams(key), owner.cookie, "DELETE"), target),
    };
  }
  return { site, path, route, index, owner, issue, list, mint, manage };
}

it("defaults to a permanent login link and keeps the address across policy changes", async () => {
  const { mint, list, manage } = await publication();
  const label = "给客户的", { id, url, token } = await mint({ label });
  expect(token).toMatch(/^[\w-]{20,}$/);
  expect(url).toBe(origin + "/v/" + token);
  expect(await links.getShare(id)).toMatchObject({ policy: "login", expiresAt: null });
  expect((await reply(list())).shares).toMatchObject([{ id, url, label, live: true, status: "live" }]);
  expect((await list((await login("Stranger")).cookie)).status).toBe(403);
  await reply(manage(id).patch({ policy: "public", expiresInDays: 7 }));
  const refreshed = await list();
  expect(refreshed.headers.get("cache-control")).toBe("private, no-store");
  expect((await refreshed.json()).shares[0].url).toBe(url);
  expect((await visit(token)).ok).toBe(true);
});

it("lists every recoverable address in one read and omits stored secrets", async () => {
  const { mint, list } = await publication();
  await mint();
  await mint();
  const lookup = vi.spyOn(links, "getShare");
  const { shares } = await reply(list());
  expect(lookup).not.toHaveBeenCalled();
  expect(shares).toHaveLength(2);
  for (const entry of shares) {
    expect(entry.url).toContain("/v/");
    for (const field of ["token", "tokenHash", "passcodeHash"]) expect(entry).not.toHaveProperty(field);
  }
});

it("opens a hash-only link even though its address cannot be shown", async () => {
  const { site, owner, list } = await publication();
  await links.createShare({ id: "old", siteId: site.id, tokenHash: hashToken("known"), createdBy: owner.id, policy: "public",
    expiresAt: null, passcodeHash: null, label: null, createdAnonId: null });
  expect((await reply(list())).shares[0].url).toBeNull();
  expect((await visit("known")).ok).toBe(true);
});

it.each([7, 30, 90])("accepts a lifetime of %i days", async expiresInDays => {
  const { mint } = await publication();
  const start = Date.now(), duration = expiresInDays * 86400000;
  const entry = await links.getShare((await mint({ expiresInDays })).id);
  expect(entry?.expiresAt).toBeGreaterThanOrEqual(start + duration);
  expect(entry?.expiresAt).toBeLessThanOrEqual(Date.now() + duration);
});
it("declines unsupported lifetimes", async () => {
  const { issue } = await publication();
  await reply(issue({ expiresInDays: 3650 }), 400);
});
it("declines codes that login links would ignore", async () => {
  const { issue } = await publication();
  expect((await reply(issue({ policy: "login", passcode: "abcd" }), 400)).error).toContain("passcode");
});

it.each(["list", "issue"])("refuses a stranger attempting to %s links", async action => {
  const { list, issue } = await publication(), { cookie } = await login();
  expect((await (action === "list" ? list(cookie) : issue({}, cookie))).status).toBe(403);
});
it("rejects an owner cookie without an origin", async () => {
  const { index, owner, route } = await publication();
  const post = request(index, owner.cookie, "POST", {});
  post.headers.delete("origin");
  expect((await collection.POST(post, route)).status).toBe(401);
});

it.each(["patch", "revoke", "invite"])("hides a link under another owner's slug during %s", async action => {
  const { id } = await (await publication()).mint({ policy: "people" });
  const other = await publication(), api = other.manage(id);
  const result = action === "revoke" ? api.revoke() : action === "patch" ? api.patch({ policy: "public" }) : api.invite({ userId: other.owner.id });
  expect((await result).status).toBe(404);
  expect(await links.getShare(id)).toMatchObject({ policy: "people", revokedAt: null });
  expect(await listGrants(id)).toEqual([]);
});

it("renaming a published link preserves its source, address and policy", async () => {
  const { mint, list, manage } = await publication();
  const { id, url } = await mint({ source: "publish", policy: "login" });
  const { token, tokenHash, policy, expiresAt } = (await links.getShare(id))!;
  const change = { label: "Weekly review", source: "publish" };
  expect((await reply(manage(id).patch({ label: change.label }))).share).toMatchObject(change);
  expect(await links.getShare(id)).toMatchObject({ ...change, token, tokenHash, policy, expiresAt });
  expect((await reply(list())).shares[0]).toMatchObject({ ...change, url });
});
it("keeps the publisher's label after an unauthorized rename", async () => {
  const { mint, manage } = await publication(), label = "Weekly review";
  const { id } = await mint({ source: "publish", policy: "login" });
  await reply(manage(id).patch({ label }));
  expect((await manage(id).patch({ label: "New" }, (await login()).cookie)).status).toBe(403);
  expect((await links.getShare(id))?.label).toBe(label);
});

it.each(["expired", "revoked", "unknown"])("hides link details when the address is %s", async state => {
  const { mint, manage, list } = await publication();
  const { id, token } = await mint({ policy: "public" });
  if (state === "expired") await rbacQuery("UPDATE site_shares SET expires_at=$1 WHERE id=$2", [Date.now() - 1000, id]);
  if (state === "revoked") {
    await manage(id).revoke();
    const { shares } = await reply(list());
    expect(shares).toMatchObject([{ id, status: "revoked", live: false }]);
    expect(shares[0].revokedAt).toBeGreaterThan(0);
  }
  expect(await visit(state === "unknown" ? "definitely-not-a-real-token" : token)).toEqual({ ok: false, reason: "notFound" });
});
it("refuses an invitation to a revoked link, and still removes one", async () => {
  const { mint, manage } = await publication();
  const { id } = await mint({ policy: "people" }), api = manage(id), friend = await login();
  await reply(api.invite({ userId: friend.id }));
  await api.revoke();
  const { revision } = (await links.getShare(id))!;
  for (const who of [{ userId: friend.id }, { email: "later@example.org" }]) expect(await reply(api.invite(who), 409)).toMatchObject({ code: "share_revoked" });
  expect((await links.getShare(id))!.revision).toBe(revision);
  expect((await reply(api.remove({ userId: friend.id }))).grants).toEqual([]);
});

it("prevents changing the audience after revocation", async () => {
  const { mint, manage } = await publication();
  const { id } = await mint({ policy: "login" }), api = manage(id);
  await api.revoke();
  expect((await api.patch({ policy: "public" })).status).toBe(409);
  expect((await links.getShare(id))?.policy).toBe("login");
});

it.each([
  ["public", false, undefined], ["login", false, "needsLogin"], ["login", true, undefined],
  ["people", false, "needsLogin"], ["people", true, "notInvited"],
  ["passcode", false, "needsPasscode"], ["passcode", false, "wrongPasscode"],
] as const)("%s link, signed in %s, refusal %s", async (policy, signedIn, reason) => {
  const { token } = await (await publication()).mint({ policy });
  const answer = await visit(token, signedIn ? (await login()).cookie : "", reason === "wrongPasscode" ? "ZZZZZZ" : undefined);
  expect(answer).toMatchObject(reason ? { ok: false, reason } : { ok: true });
});

function unlock(token: string, passcode: string, form = false, ip = "192.0.2.1") {
  const input = new Request(origin + "/api/v1/shares/" + token + "/unlock", {
    method: "POST", headers: { "x-real-ip": ip, "x-forwarded-proto": "https",
      "content-type": form ? "application/x-www-form-urlencoded" : "application/json" },
    body: form ? new URLSearchParams({ passcode }) : JSON.stringify({ passcode }),
  });
  return submitCode(input, params({ token }));
}

it("echoes generated codes once and accepts chosen and generated codes without case sensitivity", async () => {
  const { mint } = await publication();
  const auto = await mint({ policy: "passcode" });
  expect(auto.passcode).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
  expect((await links.getShare(auto.id))?.hasPasscode).toBe(true);
  expect((await visit(auto.token, "", auto.passcode!.toLowerCase())).ok).toBe(true);
  const manual = await mint({ policy: "passcode", passcode: "hunter2" });
  expect(manual.passcode).toBeUndefined();
  expect((await visit(manual.token, "", "HUNTER2")).ok).toBe(true);
});

it("revokes the old proof on rotation and keeps digests out of the reply", async () => {
  const { mint, manage } = await publication();
  const { id, token, passcode } = await mint({ policy: "passcode" });
  const opened = await unlock(token, passcode!);
  expect(opened.status).toBe(200);
  const cookie = opened.headers.get("set-cookie")!.split(";")[0];
  expect((await visit(token, cookie)).ok).toBe(true);
  const body = JSON.stringify(await reply(manage(id).patch({ policy: "passcode", passcode: "brandnew" })));
  expect(body).toContain('"hasPasscode":true');
  expect(body).not.toContain(hashToken(token));
  expect(body).not.toContain(hashPasscode("brandnew"));
  expect(await visit(token, cookie)).toMatchObject({ ok: false, reason: "needsPasscode" });
  expect((await visit(token, "", "brandnew")).ok).toBe(true);
});

it.each(["neither", "proof alone", "proof and link"])("private artifact access with %s", async scenario => {
  const { mint, site } = await publication();
  const { token, passcode } = await mint({ policy: "passcode" });
  await updateSiteVisibility(site.id, "private");
  const cookie = scenario === "neither" ? "" : (await unlock(token, passcode!)).headers.get("set-cookie")!.split(";")[0];
  const read = request("/v/" + token, cookie);
  if (scenario === "proof and link") read.headers.set("x-artifact-share", token);
  expect(await canReadSite(read, { ...site, visibility: "private" }, null)).toBe(scenario === "proof and link");
});

describe("unlock limits", () => {
  beforeEach(() => {
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "3");
    vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "1");
  });

  it.each(["same client", "another client", "browser form"])("keeps the link blocked for %s", async mode => {
    const { token, url } = await (await publication()).mint({ policy: "passcode" });
    const form = mode === "browser form";
    for (let count = 0; count < 3; count++) {
      const rejected = await unlock(token, "WRONG1", form);
      expect(rejected.status).toBe(form ? 303 : 403);
    }
    const limited = await unlock(token, "WRONG1", form, mode === "another client" ? "192.0.2.2" : undefined);
    expect(limited.status).toBe(form ? 303 : 429);
    if (form) expect(limited.headers.get("location")).toBe(url + "?e=slow");
    else expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("lets the same client open a second link while the first is blocked", async () => {
    const { mint } = await publication();
    const first = await mint({ policy: "passcode" }), second = await mint({ policy: "passcode" });
    for (const status of [403, 403, 403, 429, 429]) expect((await unlock(first.token, "WRONG1")).status).toBe(status);
    const response = await unlock(second.token, second.passcode!);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("ah_pass_");
  });

  it("stops one client after ten separate links while leaving another client alone", async () => {
    vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
    const { mint } = await publication();
    for (let i = 0; i < 12; i++) {
      const { token } = await mint({ policy: "passcode" });
      const result = await unlock(token, "WRONG1", false, i === 11 ? "192.0.2.2" : "192.0.2.1");
      expect(result.status).toBe(i === 10 ? 429 : 403);
    }
  });

  it("redirects forms back to the link and sets an HttpOnly proof on success", async () => {
    const { token, passcode, url } = await (await publication()).mint({ policy: "passcode" });
    const failed = await unlock(token, "NOPE12", true);
    expect(failed.status).toBe(303);
    expect(failed.headers.get("location")).toBe(url + "?e=wrong");
    const success = await unlock(token, passcode!, true);
    expect(success.status).toBe(303);
    expect(success.headers.get("location")).toBe(url);
    expect(success.headers.get("set-cookie")).toContain("HttpOnly");
  });
});

async function invitations(policy = "people") {
  const page = await publication();
  const { id, token } = await page.mint({ policy });
  const api = page.manage(id);
  const save = (grants: object[]) => reply(api.patch({ grants }));
  return { ...page, ...api, id, token, save };
}

it("matches an existing account by email and stops admitting it on removal", async () => {
  const { invite, remove, token } = await invitations();
  const reader = await login();
  expect(await visit(token, reader.cookie)).toMatchObject({ ok: false, reason: "notInvited" });
  expect(await reply(invite({ email: reader.email }))).toMatchObject({ status: "linked", grant: { userId: reader.id } });
  expect((await visit(token, reader.cookie)).ok).toBe(true);
  expect(await visit(token, (await login()).cookie)).toMatchObject({ ok: false, reason: "notInvited" });
  await remove({ userId: reader.id });
  expect(await visit(token, reader.cookie)).toMatchObject({ ok: false, reason: "notInvited" });
});

const email = "later@corp.example";
it("shows a pending invitation until the address signs in", async () => {
  const { invite, list, token } = await invitations(), email = "newcomer@partner.example";
  expect(await reply(invite({ email }))).toMatchObject({ status: "pending", code: "pending_email", grant: { userId: null, email, pending: true } });
  expect((await reply(list())).shares[0].grants).toMatchObject([{ email, pending: true }]);
  expect((await visit(token, (await login("Recipient", email)).cookie)).ok).toBe(true);
});

it("folds case on invitation and withdrawal", async () => {
  const { invite, remove, id } = await invitations();
  for (const address of ["Partner@Example.com", "partner@example.com", "PARTNER@EXAMPLE.COM"]) await invite({ email: address });
  expect(await listGrants(id)).toHaveLength(1);
  await remove({ email: "PARTNER@example.com" });
  expect(await listGrants(id)).toEqual([]);
});
it("never inserts malformed email", async () => {
  const { id, invite } = await invitations();
  expect((await invite({ email: "not-an-address" })).status).toBe(400);
  expect(await listGrants(id)).toEqual([]);
});

it("changes the audience and the grant list atomically", async () => {
  const { id, patch, token } = await invitations("public");
  const guest = await login(), userId = guest.id;
  await reply(patch({ policy: "people", grants: [{ userId }] }));
  expect((await visit(token, guest.cookie)).ok).toBe(true);
  expect(await listGrants(id)).toMatchObject([{ userId }]);
});
it("rolls back the audience change for an invalid grant", async () => {
  const { id, patch } = await invitations("public");
  expect((await patch({ policy: "people", grants: [{ email: "not-an-email" }] })).status).toBe(400);
  expect((await links.getShare(id))?.policy).toBe("public");
});
it("preserves the dates of retained guests and refuses a removed guest", async () => {
  const { id, save, token } = await invitations(), guest = await login();
  const person = { userId: guest.id };
  await save([person, { email: "pending@example.net" }]);
  const kept = (await listGrants(id)).find(row => row.userId === guest.id)!;
  expect(kept).toMatchObject(person);
  await save([person]);
  expect(await listGrants(id)).toEqual([kept]);
  await save([]);
  expect(await listGrants(id)).toEqual([]);
  expect((await visit(token, guest.cookie)).ok).toBe(false);
});
it("retains the original invitation audit data when a pending recipient signs in", async () => {
  const { save, id, token } = await invitations();
  await save([{ email }]);
  const original = await listGrants(id);
  const recipient = await login("Recipient", email);
  for (const person of [{ userId: recipient.id }, { email }]) {
    await save([person]);
    expect(await listGrants(id)).toEqual(original);
    expect((await visit(token, recipient.cookie)).ok).toBe(true);
  }
});

it.each(["known", "unknown"])("does not reveal a %s account after the write credential expires", async kind => {
  const { patch } = await invitations();
  const userId = kind === "known" ? (await login()).id : "absent";
  vi.spyOn(commits, "withPermissionCommit").mockRejectedValue(new AuthError("Credential revoked"));
  expect(await reply(patch({ grants: [{ userId }] }), 401)).toMatchObject({ error: "Credential revoked" });
});

const search = (term: string, cookie?: string) => directory(request("/api/v1/users/search?q=" + encodeURIComponent(term), cookie));
it("requires a session for the invitation directory", async () => {
  expect((await search("re")).status).toBe(401);
});
it.each([" z ", "%"])("rejects a short prefix %j", async term => {
  const { cookie } = await login();
  expect(await reply(search(term, cookie), 400)).toEqual({ error: "The search term must be at least 2 characters", users: [] });
});
it.each(["%%", "_h"])("treats %s as literal text", async term => {
  const { cookie } = await login();
  await login("Zhangsan");
  await login("Lisi");
  expect((await reply(search(term, cookie))).users).toEqual([]);
});
it("returns only display name, address and ID for both prefixes", async () => {
  const { cookie } = await login(), { id, email, displayName } = await login("Zhangsan", "zhangsan@corp.example");
  for (const prefix of ["zhang", "zhangsan@"]) expect((await reply(search(prefix, cookie))).users).toEqual([{ id, displayName, email }]);
});
it("neither matches nor discloses an unverified address", async () => {
  const { cookie } = await login(), displayName = "Spoofer", email = "ceo@corp.example";
  const { id } = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), emailVerified: false, displayName, email });
  expect((await reply(search("ceo@", cookie))).users).toEqual([]);
  expect((await reply(search("spoof", cookie))).users).toEqual([{ id, displayName, email: null }]);
});

it.each(["owner", "reader", "anonymous"])("visit history access for %s", async actor => {
  const { owner, site, path, mint, route } = await publication();
  const reader = await login("Stranger"), { id: shareId } = await mint({ policy: "public" });
  await links.recordSiteOpen({ siteId: site.id, shareId, userId: reader.id, anonId: null, ip: "203.0.113.1", userAgent: "probe", viewedAt: Date.now() }, 0);
  const cookie = actor === "owner" ? owner.cookie : actor === "reader" ? reader.cookie : "";
  const result = await history(request(path + "/views", cookie), route);
  expect(result.status).toBe(actor === "owner" ? 200 : 403);
  if (actor === "owner") expect((await result.json()).views).toMatchObject([{ shareId, userId: reader.id, displayName: reader.displayName }]);
});

it.each(["owner", "public reader", "login link", "no access"])("fork access for %s", async source => {
  const { owner, path, site, mint, route } = await publication();
  const actor = source === "owner" ? owner : await login();
  await updateSiteVisibility(site.id, source === "public reader" ? "public" : "private");
  const post = request(path + "/fork", actor.cookie, "POST");
  if (source === "login link" || source === "no access") {
    const { token } = await mint({ policy: "login" });
    if (source === "login link") {
      expect((await copy(post.clone(), route)).status).toBe(404);
      post.headers.set("x-artifact-share", token);
    }
  }
  const result = await copy(post, route);
  expect(result.status).toBe(source === "no access" ? 404 : 200);
  if (source === "login link") {
    const fork = await getSiteView((await result.json()).slug);
    expect(fork?.site).toMatchObject({ ownerId: actor.id, visibility: "private" });
  }
});
