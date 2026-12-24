import { expect, it } from "vitest";
import { POST as adopt } from "@/lib/application/identity/adopt";
import { auditRow } from "@/lib/audit";
import { insertAdminLog } from "@/lib/db-admin";
import { claimSiteAudited, getSite, insertAudit, listAudit, listSitesByOwner } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { account, origin, publication, request, workspace } from "./fixtures/administration";
import { adoptAnonymousSites, setSiteOwnerIfUnowned, transferSiteOwner } from "./fixtures/legacy-identity";
import { testAudit } from "./helpers";

workspace();

const browser = "anon_field_notes";
const upload = (anonOwnerId?: string, ownerId?: string) => publication({ visibility: "public", anonOwnerId, ownerId });

it.each([
  { proof: "shared edit token", source: browser, valid: true },
  { proof: "matching legacy token", source: undefined, valid: true },
  { proof: "wrong legacy token", source: undefined, valid: false },
])("POST /api/v1/me/adopt declines $proof", async ({ source, valid }) => {
  const { slug, id, editToken } = await upload(source);
  const login = await mintSession(request("/"), (await account()).id);
  const response = await adopt(request("/api/v1/me/adopt", { origin, cookie: login.cookie.split(";")[0] }, "POST", {
    sites: [{ slug, editToken: valid ? editToken : "different" }],
  }));
  expect(response.status).toBe(400);
  expect(await getSite(id)).toMatchObject({ ownerId: null });
  if (source) {
    const creator = await account();
    expect(await adoptAnonymousSites(source, creator.id)).toBe(1);
    expect(await getSite(id)).toMatchObject({ ownerId: creator.id });
  }
});

it("moves both browser uploads once and clears both browser handles", async () => {
  const author = await account();
  const pair = [await upload(browser), await upload(browser)];
  const unrelated = await upload("anon_elsewhere");
  expect(await adoptAnonymousSites(browser, author.id)).toBe(2);
  for (const { id } of pair) expect(await getSite(id)).toMatchObject({ ownerId: author.id, anonOwnerId: null });
  expect(await getSite(unrelated.id)).toMatchObject({ ownerId: null });
  expect(await adoptAnonymousSites(browser, author.id)).toBe(0);
});

it("a browser handle left on an owned upload cannot transfer it", async () => {
  const author = await account();
  const { id } = await upload(browser, author.id);
  expect(await adoptAnonymousSites(browser, (await account()).id)).toBe(0);
  expect(await getSite(id)).toMatchObject({ ownerId: author.id });
});

it("a first assignment fills a vacant owner slot", async () => {
  const { id } = await upload();
  const author = await account();
  expect(await getSite(id)).toMatchObject({ ownerId: null });
  expect(await setSiteOwnerIfUnowned(id, author.id)).toBe(true);
  expect(await getSite(id)).toMatchObject({ ownerId: author.id });
});

it("the sole successful concurrent claimant is the recorded owner", async () => {
  const { id } = await upload();
  const candidates = [await account(), await account()];
  const results = await Promise.all(candidates.map(user => setSiteOwnerIfUnowned(id, user.id)));
  expect(results.filter(Boolean)).toHaveLength(1);
  expect((await getSite(id))?.ownerId).toBe(candidates[results.indexOf(true)].id);
});

it("a later claim cannot replace the first account", async () => {
  const { id } = await upload();
  const author = await account();
  expect(await setSiteOwnerIfUnowned(id, author.id)).toBe(true);
  expect(await setSiteOwnerIfUnowned(id, (await account()).id)).toBe(false);
  expect((await getSite(id))?.ownerId).toBe(author.id);
});

it("ownership lists separate two authors and follow an explicit transfer", async () => {
  const first = await account(), second = await account();
  const guide = await upload(), index = await upload();
  await setSiteOwnerIfUnowned(guide.id, first.id);
  await setSiteOwnerIfUnowned(index.id, second.id);
  expect((await listSitesByOwner(first.id)).map(site => site.slug)).toEqual([guide.slug]);
  await transferSiteOwner(guide.id, second.id);
  expect((await getSite(guide.id))?.ownerId).toBe(second.id);
  expect(await listSitesByOwner(first.id)).toEqual([]);
});

function receipt(site: string, userId: string) {
  return auditRow(testAudit({ actor: { kind: "user", userId, anonId: null } }), site, null, "claim");
}

it.each(["site history", "administrator log"])("a collision in the %s cancels the entire assignment", async journal => {
  const { id } = await upload();
  const { id: user } = await account();
  const event = receipt(id, user);
  const admin = {
    id: createId("entry"), actorUserId: user, actorKind: "user" as const, action: "site.assign_owner" as const,
    targetKind: "site" as const, targetId: id, reason: "Recovered upload", createdAt: Date.now(), ip: null,
  };
  await insertAudit(event);
  const previous = await listAudit(id);
  await expect(claimSiteAudited(id, user, event)).rejects.toThrow();
  expect((await getSite(id))?.ownerId).toBeNull();
  if (journal === "administrator log") {
    await insertAdminLog(admin);
    await expect(claimSiteAudited(id, user, receipt(id, user), admin)).rejects.toThrow();
    expect((await getSite(id))?.ownerId).toBeNull();
  }
  expect(await listAudit(id)).toEqual(previous);
  expect(await claimSiteAudited(id, user, receipt(id, user))).toBe(true);
  expect(await getSite(id)).toMatchObject({ ownerId: user });
  expect(await claimSiteAudited(id, user, receipt(id, user))).toBe(false);
});

it("an audited claim returns false on replay and writes just one receipt", async () => {
  const { id } = await upload();
  const { id: user } = await account();
  const claim = () => claimSiteAudited(id, user, receipt(id, user));
  expect(await claim()).toBe(true);
  expect(await claim()).toBe(false);
  expect(await listAudit(id)).toMatchObject([{ action: "claim", actorUserId: user }]);
});

it("a duplicate administrator entry leaves a new site's first history slot empty", async () => {
  const { id } = await upload();
  const owner = await account();
  const entry = {
    id: createId("entry"), targetKind: "site" as const, targetId: id, action: "site.assign_owner" as const,
    actorKind: "user" as const, actorUserId: owner.id, createdAt: Date.now(), ip: null, reason: "Restore ownership",
  };
  await insertAdminLog(entry);
  expect(await listAudit(id)).toEqual([]);
  await expect(claimSiteAudited(id, owner.id, receipt(id, owner.id), entry)).rejects.toThrow();
  expect(await getSite(id)).toMatchObject({ ownerId: null });
  expect(await listAudit(id)).toEqual([]);

  expect(await claimSiteAudited(id, owner.id, receipt(id, owner.id))).toBe(true);
  expect((await getSite(id))?.ownerId).toBe(owner.id);
  expect(await listAudit(id)).toMatchObject([{ action: "claim", actorUserId: owner.id }]);
});
