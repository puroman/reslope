import { expect, it, beforeEach } from "vitest";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import * as store from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { linkVisitor } from "@/lib/share";
import { listGuests, findPerson } from "@/lib/sharing/links";
import type { InsertShareInput, SiteOpen } from "@/lib/types";
import { isolatedSharing } from "./fixtures/sharing";
import { insertSite, inviteGuest, listGrants, revokeShare, uninviteGuest } from "./fixtures/stored";

isolatedSharing();
const siteId = "report", cutoff = 1_700_000_000_000;
beforeEach(() => insertSite({ id: siteId, slug: siteId, title: "Report", kind: "single", visibility: "public", editToken: "edit" }));

const account = (name: string | null = null) =>
  upsertUser({ authProvider: "test", providerSubject: createId("account"), displayName: name });
function link(options: Partial<InsertShareInput> = {}) {
  return store.createShare({
    siteId, id: createId("share"), policy: "people", tokenHash: createId("digest"),
    createdAnonId: null, createdBy: null, label: null, expiresAt: null, passcodeHash: null, ...options,
  });
}
function redacted(value: object) {
  for (const key of ["token", "tokenHash", "passcodeHash"]) expect(value).not.toHaveProperty(key);
  for (const secret of ["recoverable", "link-digest", "code-digest"]) expect(JSON.stringify(value)).not.toContain(secret);
}

it("keeps secrets in both storage lookups and omits them from both public projections", async () => {
  const fields = { id: "protected", label: "给客户的", siteId, createdBy: (await account("Owner")).id, createdAnonId: null,
    expiresAt: cutoff, policy: "passcode" as const };
  const secrets = { token: "recoverable", tokenHash: "link-digest", passcodeHash: "code-digest" };
  const start = Date.now();
  const saved = await link({ ...fields, ...secrets });
  expect(saved).toMatchObject({ ...fields, revokedAt: null, hasPasscode: true });
  expect(saved.createdAt).toBeGreaterThanOrEqual(start);
  redacted(saved);
  const listed = await store.listShares(siteId);
  expect(listed).toEqual([saved]);
  redacted(listed[0]);
  for (const row of [await store.getShare(saved.id), await store.getShareByTokenHash(secrets.tokenHash)]) {
    expect(row).toMatchObject({ ...saved, ...secrets });
  }
});

it("stores a null digest for login links", async () => {
  const saved = await link({ policy: "login" });
  expect(saved.hasPasscode).toBe(false);
  expect(await store.getShare(saved.id)).toMatchObject({ passcodeHash: null });
});
it.each(["id", "digest"])("returns null for an unknown %s", async key => {
  const lookup = key === "id" ? store.getShare : store.getShareByTokenHash;
  expect(await lookup("absent")).toBeNull();
});

it("retains inactive links and the first revocation in a stable per-site history", async () => {
  const ids = ["first", "expired", "revoked", "both"];
  for (const id of ids) {
    await link({ id, tokenHash: id, expiresAt: id === "expired" || id === "both" ? cutoff - 1 : null });
    if (id === "both" || id === "revoked") {
      await revokeShare(id, cutoff);
      await revokeShare(id, cutoff + 60000);
      expect(await store.getShareByTokenHash(id)).toMatchObject({ id, revokedAt: cutoff });
      expect((await store.getShare(id))?.revokedAt).toBe(cutoff);
    }
  }
  const rows = await store.listShares(siteId);
  expect(rows.map(row => row.id).sort()).toEqual(ids.sort());
  rows.forEach(redacted);
  expect(await store.listShares(siteId)).toEqual(rows);
  expect(await store.listShares("another")).toEqual([]);
});

const address = "Boss@Example.COM";
const invited = (id: string, userId: string) => linkVisitor({ userId }, async () => null).isInvited(id);

it.each([
  ["exact", address, true, true], ["lowercase", address.toLowerCase(), true, true], ["uppercase", address.toUpperCase(), true, true],
  ["missing address", null, true, false], ["blank address", "", true, false],
  ["different address", "other@example.org", true, false], ["unverified", address.toLowerCase(), false, false],
] as const)("checks the recipient's address when it is %s", async (_, email, verified, allow) => {
  const { id } = await link(), reader = await account(), author = await account("Invited reader");
  await inviteGuest(id, { userId: author.id });
  await inviteGuest(id, { email: address }, author.id);
  expect(await invited(id, author.id)).toBe(true);
  await rbacQuery(`UPDATE users SET email=$1,email_verified=${verified ? "TRUE" : "FALSE"} WHERE id=$2`, [email, reader.id]);
  expect(await invited(id, reader.id)).toBe(allow);
});

it.each(["another link", "no invitations", "absent account", "invitation author"])("refuses access for %s", async reason => {
  const { id } = await link(), reader = await account();
  if (reason === "another link") await inviteGuest((await link()).id, { userId: reader.id });
  if (reason === "invitation author") await inviteGuest(id, { email: address }, reader.id);
  if (reason === "absent account") await inviteGuest(id, { userId: reader.id });
  expect(await invited(id, reason === "absent account" ? "unknown" : reader.id)).toBe(false);
});

it("deduplicates both identities, shows a name only for the account, and removes each independently", async () => {
  const { id } = await link(), { id: userId, displayName } = await account("同事小王");
  for (const email of [address, address.toLowerCase()]) {
    await inviteGuest(id, { userId });
    await inviteGuest(id, { email }, userId);
  }
  expect(await invited(id, userId)).toBe(true);
  expect(await listGrants(id)).toHaveLength(2);
  const people = (await listGuests(rbacQuery, siteId, id)).get(id)!;
  expect(people.find(row => row.userId === userId)).toMatchObject({ userId, displayName, email: null });
  expect(people.find(row => row.userId === userId)?.grantedAt).toBeGreaterThan(0);
  expect(people.find(row => row.email)).toMatchObject({ userId: null, displayName: null, email: address });
  await uninviteGuest(id, { email: address.toUpperCase() });
  expect(await listGrants(id)).toMatchObject([{ userId }]);
  await uninviteGuest(id, { userId });
  expect(await listGrants(id)).toEqual([]);
  await uninviteGuest(id, { userId });
  expect(await listGrants(id)).toEqual([]);
});

it.each(["lookup", "invite", "remove"])("rejects an empty target during %s", async action => {
  const { id } = await link();
  if (action === "invite") await expect(inviteGuest(id, {})).rejects.toThrow();
  else await expect(action === "lookup" ? findPerson(rbacQuery, {}) : uninviteGuest(id, { email: "" })).rejects.toThrow("email is required");
  expect(await listGrants(id)).toEqual([]);
});
it("selects the account when both keys are available", async () => {
  const { id } = await link(), { id: userId } = await account();
  await inviteGuest(id, { userId, email: "x@y.z" });
  expect(await listGrants(id)).toMatchObject([{ userId, email: null }]);
});

async function record(times: number[]) {
  const { id: shareId } = await link();
  const events: SiteOpen[] = [];
  for (const viewedAt of times) {
    const reader = times.length === 2 && viewedAt === cutoff ? { userId: "member", anonId: null, ip: "192.0.2.1", userAgent: "Browser" }
      : { userId: null, anonId: "anonymous", ip: null, userAgent: null };
    const event = { ...reader, siteId, shareId, viewedAt };
    await store.recordSiteOpen(event, 0);
    events.unshift(event);
  }
  return events;
}

it("lists complete visits newest first within the chosen site and limit", async () => {
  const events = await record([cutoff, cutoff + 1]);
  expect(await store.listSiteOpens(siteId, 10)).toEqual(events);
  expect(await store.listSiteOpens(siteId, 1)).toEqual(events.slice(0, 1));
  expect(await store.listSiteOpens("another", 10)).toEqual([]);
});

it("pruning counts only visits strictly before the cutoff", async () => {
  const events = await record([cutoff - 2, cutoff - 1, cutoff, cutoff + 1]);
  for (const [until, removed, kept] of [[cutoff, 2, 2], [cutoff, 0, 2], [cutoff + 2, 2, 0]]) {
    expect(await store.pruneShareViews(until)).toBe(removed);
    expect(await store.listSiteOpens(siteId, 10)).toEqual(events.slice(0, kept));
  }
});
