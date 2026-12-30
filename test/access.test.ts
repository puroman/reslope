import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decideAuthority, decideRead, decideVersions, linkDenial, type AccessFacts } from "@/lib/access";
import { GET as thumbnailGET } from "@/lib/application/thumbnail";
import { POST as unlock } from "@/lib/application/share-unlock";
import { bindBackgroundShare } from "@/lib/background-session";
import { sha256hex } from "@/lib/crypto";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { authorizePreview } from "@/lib/preview-access";
import { publicationPolicy } from "@/lib/publication-policy";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { canReadVersion, hashPasscode, hashToken, resolveShareAccess } from "@/lib/share";
import { createSite, editSite } from "@/lib/sites";
import { getThumbnails } from "@/lib/storage";
import type { InsertShareInput, ShareRow, Site } from "@/lib/types";
import { testAudit } from "./helpers";

const origin = "https://hub.example";
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
beforeEach(() => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  __resetRateLimitForTests();
});
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
  __resetRateLimitForTests();
});

async function account(email = createId("mail") + "@work.example") {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email, emailVerified: true });
  return { user, cookie: (await mintSession(new Request(origin), user.id)).cookie.split(";")[0] };
}
async function privateSite(ownerId: string) {
  const { site } = await createSite({ mode: "paste", html: "<h1>First</h1>" }, { ownerId });
  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  return (await getSite(site.id))!;
}
async function link(siteId: string, input: Partial<InsertShareInput> = {}) {
  const token = createId("token");
  const share = await createShare({
    id: createId("shr"), siteId, tokenHash: hashToken(token), policy: "public", mode: "view", versionId: null,
    passcodeHash: null, expiresAt: null, createdAnonId: null, label: null, createdBy: null, ...input,
  });
  return { share, request: (cookie = "", path = "/") => new Request(origin + path, { headers: { cookie, "x-artifact-share": token } }), token };
}

it("checks access to the source version of both current and fallback thumbnails", async () => {
  const owner = await account(), site = await privateSite(owner.user.id);
  const fixed = await link(site.id, { versionId: site.currentVersionId }), latest = await link(site.id);
  const edited = await editSite(site.slug, { content: "<h1>Unreleased</h1>" }, testAudit());
  if (!edited || "conflict" in edited) throw new Error("Fixture edit failed");
  const picture = async (versionId: string) => {
    await getThumbnails().writeThumbnail(site.id, new Uint8Array([1, 2, 3]), "image/webp", false);
    await rbacQuery("DELETE FROM site_thumbnails WHERE site_id=$1", [site.id]);
    await rbacQuery("INSERT INTO site_thumbnails(site_id,version_id,status,content_type,updated_at) VALUES($1,$2,'ready','image/webp',$3)", [site.id, versionId, Date.now()]);
  };
  const status = async (request: Request) => (await thumbnailGET(request, params({ slug: site.slug }))).status;
  await picture(edited.version.id);
  const policy = vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  try {
    expect(await status(new Request(origin, { headers: { cookie: owner.cookie } }))).toBe(404);
  } finally {
    policy.mockRestore();
  }
  expect(await status(latest.request())).toBe(200);
  expect(await status(new Request(origin, { headers: { cookie: owner.cookie } }))).toBe(200);
  expect(await status(fixed.request())).toBe(404);
  await picture(site.currentVersionId);
  expect(await status(fixed.request())).toBe(200);
  expect(await status(latest.request())).toBe(404);
  expect(await status(new Request(origin, { headers: { cookie: owner.cookie } }))).toBe(200);

  // Making the latest version public does not make the older, private version public.
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [site.id]);
  const exact = new Request(origin + "/?v=" + site.currentVersionId + "&exact=1");
  expect(await status(new Request(origin))).toBe(404);
  expect(await status(exact)).toBe(404);
  await rbacQuery("UPDATE sites SET official_version_id=$2 WHERE id=$1", [site.id, site.currentVersionId]);
  expect(await status(exact)).toBe(200);
});

it("closes an open preview of a team link when its reader becomes a guest", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example,partner.example");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const owner = await account(), reader = await account(createId("mail") + "@partner.example");
  const site = await privateSite(owner.user.id), team = await link(site.id, { policy: "login" });
  const key = (await authorizePreview(team.request(reader.cookie), site, null))!.key;
  expect(await authorizePreview(new Request(origin), site, key)).not.toBeNull();
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  expect(await resolveShareAccess(team.request(reader.cookie), team.token)).toMatchObject({ ok: false, reason: "notInvited" });
  expect(await authorizePreview(new Request(origin), site, key)).toBeNull();
});

it("accepts only passcode proof the server issued, so guesses cannot skip the unlock limit", async () => {
  const owner = await account(), site = await privateSite(owner.user.id);
  const { share, token, request } = await link(site.id, { policy: "passcode", passcodeHash: hashPasscode("4821") });
  const expiry = Date.now() + 60_000;
  const guess = `ah_pass_${share.id}=${expiry}.${sha256hex(`${share.id}:${hashPasscode("4821")}:${expiry}`)}`;
  expect(await resolveShareAccess(request(guess), token)).toMatchObject({ ok: false, reason: "needsPasscode" });
  const unlocked = await unlock(new Request(origin, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ passcode: "4821" }),
  }), params({ token }));
  const cookie = unlocked.headers.get("set-cookie")!.split(";")[0];
  expect((await resolveShareAccess(request(cookie), token)).ok).toBe(true);
  expect((await resolveShareAccess(request(cookie.replace(/=\d+/, `=${Date.now() + 86_400_000}`)), token)).ok).toBe(false);
});

it("gives background work through an edit link the versions the link itself opens", async () => {
  const owner = await account(), reader = await account(), site = await privateSite(owner.user.id);
  const edit = await link(site.id, { policy: "login", mode: "edit" });
  if (!await editSite(site.slug, { content: "<h1>Second</h1>" }, testAudit())) throw new Error("Fixture edit failed");
  const fresh = (await getSite(site.id))!;
  const background = new Request(origin, { headers: { cookie: reader.cookie } });
  bindBackgroundShare(background, hashToken(edit.token));
  for (const request of [edit.request(reader.cookie), background]) {
    expect(await canReadVersion(request, fresh, fresh.currentVersionId)).toBe(true);
    expect(await canReadVersion(request, fresh, site.currentVersionId)).toBe(false);
  }
});

const site = { visibility: "private", currentVersionId: "current", officialVersionId: "official", deletedAt: null, takenDownAt: null } as Site;
const share = (input: Partial<ShareRow> = {}) => ({ id: "link", policy: "public", mode: "view", versionId: null, passcodeHash: null, ...input }) as ShareRow;
function facts(input: Partial<AccessFacts> = {}): AccessFacts {
  const no = async () => false, none = async () => null;
  return {
    signedIn: true, operator: false, creatorToken: false, creatorCookie: false, creatorRole: "owner", linkPresented: false,
    tenantActive: async () => true, accountRole: none, managementRole: none, mainRole: none, mainOpen: no, openToEveryone: no, viewerEdit: no,
    isGuest: no, link: none, moderator: no, readsHistory: async role => role === "owner" || role === "editor", ...input,
  };
}
const yes = async () => true;
const at = (value: ShareRow) => ({ linkPresented: true, link: async () => value });

it.each<[string, Partial<AccessFacts>, Partial<Site>, string | null, string, string | null, string]>([
  ["a stranger", {}, {}, null, "none", null, ""],
  ["the owner", { accountRole: async () => "owner" }, {}, "owner", "account", "capability", "current official old"],
  ["the owner of a deleted artifact", { accountRole: async () => "owner" }, { deletedAt: 1 }, null, "none", null, ""],
  ["the owner in a disabled team", { accountRole: async () => "owner", tenantActive: async () => false }, {}, null, "none", null, ""],
  ["the owner of a taken-down artifact", { accountRole: async () => "owner" }, { takenDownAt: 1 }, "owner", "account", "capability", "current official old"],
  ["a colleague on a team artifact", { mainRole: async () => "commenter" }, {}, "commenter", "main", "public", "current official"],
  ["a colleague after a takedown", { mainRole: async () => "commenter" }, { takenDownAt: 1 }, "commenter", "main", null, ""],
  ["a moderator after a takedown", { moderator: yes }, { takenDownAt: 1 }, null, "none", "admin", "current official"],
  ["anyone on an open artifact", { signedIn: false, mainOpen: yes }, { visibility: "public" }, null, "none", "public", "current official"],
  ["anyone on a private artifact with stale open sharing", { signedIn: false, mainOpen: yes }, {}, null, "none", null, ""],
  ["an anonymous visitor with an everyone grant", { signedIn: false, openToEveryone: yes }, {}, "viewer", "everyone", "public", "current official"],
  ["a guest with an everyone grant", { openToEveryone: yes, isGuest: yes }, {}, "viewer", "everyone", "public", "current official"],
  ["a signed-in edit link", at(share({ mode: "edit" })), {}, "editor", "share", "share", "current official"],
  ["an anonymous edit link", { signedIn: false, ...at(share({ mode: "edit" })) }, {}, "viewer", "share", "share", "current official"],
  ["a fixed-version edit link", at(share({ mode: "edit", versionId: "old" })), {}, "viewer", "share", "share", "old"],
  ["a viewer with a comment link", { accountRole: async () => "viewer", ...at(share({ mode: "comment", versionId: "old" })) }, {}, "commenter", "share", "share", "current official old"],
  ["an editor with a view link", { accountRole: async () => "editor", ...at(share()) }, {}, "editor", "account", "capability", "current official old"],
  ["a link in the background", { link: async () => share({ mode: "edit" }) }, {}, "editor", "share", "share", "current official"],
])("decides what %s may open", async (_who, known, state, role, source, read, versions) => {
  const target = { ...site, ...state }, input = facts(known);
  expect(await decideAuthority(target, input)).toEqual({ role, source });
  expect(await decideRead(target, input)).toBe(read);
  const allowed = await decideVersions(target, input);
  expect(["current", "official", "old"].filter(allowed).join(" ")).toBe(versions);
});

it("admits only the people a link names", async () => {
  const visitor = { userId: "reader" as string | null, isGuest: async () => false, isInvited: yes, passcodeDenial: async () => null };
  const denial = (policy: string, input: object = {}, passcodeHash: string | null = null) =>
    linkDenial(share({ policy: policy as ShareRow["policy"], passcodeHash }), { ...visitor, ...input });
  expect(await denial("public", { userId: null })).toBeNull();
  expect(await denial("login")).toBeNull();
  expect(await denial("login", { userId: null })).toBe("needsLogin");
  expect(await denial("login", { isGuest: yes })).toBe("notInvited");
  expect(await denial("people", { isGuest: yes })).toBeNull();
  expect(await denial("people", { userId: null })).toBe("needsLogin");
  expect(await denial("people", { isInvited: async () => false })).toBe("notInvited");
  expect(await denial("passcode", { userId: null }, "hash")).toBeNull();
  expect(await denial("passcode", { passcodeDenial: async () => "wrongPasscode" }, "hash")).toBe("wrongPasscode");
  expect(await denial("passcode")).toBe("needsPasscode");
  expect(await denial("retired-policy")).toBe("notFound");
});
