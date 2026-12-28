import { describe, expect, it } from "vitest";
import { rbacQuery as sql, rbacTransaction } from "@/lib/db";
import { getShare } from "@/lib/db-shares";
import { receiptShare, rememberShareAccess, returnsByLink } from "@/lib/notifications/receipts";
import { requireCommentAccess, resolveCommentAccess, resolveCommentRecipientAccess } from "@/lib/comments/access";
import { describeCommentPermissions, type CommentAccessFacts } from "@/lib/comments/permissions";
import { getSiteBySlug } from "@/lib/db-sites";
import { discussionViewer } from "@/lib/comments/viewer";
import { mentionAudience } from "@/lib/comments/mentions";
import { mayMention } from "@/lib/discussions/mentions";
import { visibleSpaces } from "@/lib/discussions/visibility";
import { parameters } from "@/lib/discussions/model";
import { authorizePreview } from "@/lib/preview-access";
import { buildPasscodeCookie, canReadVersion, hashToken, resolveShareAccess, sharePolicyAccess } from "@/lib/share";
import type { SharePolicy } from "@/lib/types";
import { account, board as discussion, origin, type Visitor } from "./fixtures/discussion";
import { revokeShare } from "./fixtures/stored";
import { putUserSiteRole } from "./site-role";

function visit({ cookie, token }: Visitor = {}, query = "") {
  const headers = new Headers();
  if (cookie !== undefined) headers.set("cookie", cookie);
  if (token) headers.set("x-artifact-share", token);
  return new Request(origin + "/api/comments" + query, { headers });
}

async function board(visibility: "private" | "public" = "private") {
  const b = await discussion(visibility);
  await sql("UPDATE site_comment_settings SET reader_access=0 WHERE site_id=$1", [b.site.id]);
  return b;
}

function grants(facts: CommentAccessFacts) {
  const { canReadArtifact, canReadMainArtifact, canReadMainDiscussion } = facts;
  return Object.entries({
    canReadArtifact, canReadMainArtifact, canReadMainDiscussion, ...describeCommentPermissions(facts),
  }).filter(([, yes]) => yes).map(([key]) => key).sort();
}

async function invitation(policy: SharePolicy = "public") {
  const b = await board("private");
  const link = await b.link("comment", policy);
  const signed = visit(link.as(b.reader));
  const receipt = () => rememberShareAccess(sql, signed, b.site, link.scope, b.reader.session);
  const recipient = () => resolveCommentRecipientAccess(b.site, link.scope, b.reader.id);
  const read = (request = signed) => resolveCommentAccess(request, b.site, link.scope);
  return { ...b, another: b.link, link, read, signed, receipt, recipient };
}

describe("Returning to a private discussion", () => {
  it("distinguishes a saved visit from a token before and after revocation", async () => {
    const { recipient, receipt, read, reader, link, author, signed, site, main } = await invitation();
    const inspect = ["canAggregate", "canManageSettings", "canModerate", "canRead", "canReadArtifact",
      "canReadMainArtifact", "canReadMainDiscussion", "canResolveAny"];
    const owner = () => read(visit(author)).then(grants);
    const returning = () => read(visit(reader)).then(grants);
    expect(grants(await read(visit({ cookie: "", token: link.token })))).toEqual(["canRead", "canReadArtifact"]);
    expect(await owner()).toEqual([...inspect, "canCreate", "canReply"].sort());
    expect(grants(await recipient())).toEqual([]);
    await receipt();
    expect(await returning()).toEqual(["canCreate", "canRead", "canReadArtifact", "canReply"]);
    expect(grants(await recipient())).toEqual(["canRead", "canReadArtifact"]);
    expect(grants(await read(visit({ ...reader, token: "wrong" })))).toEqual([]);
    expect(grants(await resolveCommentAccess(signed, site, main))).toEqual([]);
    await revokeShare(link.id);
    expect(await returning()).toEqual([]);
    expect(grants(await read())).toEqual([]);
    expect(await owner()).toEqual(inspect);
    expect(grants(await recipient())).toEqual([]);
  });

  it("accepts the presented link only on its own site and discussion", async () => {
    const { signed, link, read, another, site } = await invitation();
    const allowed = await read();
    expect(allowed.shareMode).toBe("comment");
    expect(describeCommentPermissions(allowed).canReply).toBe(true);
    expect(grants(await resolveCommentAccess(signed, site, (await another()).scope))).toEqual([]);
    expect((await resolveCommentAccess(signed, (await board()).site, link.scope)).canReadArtifact).toBe(false);
  });

  it.each(["header", "URL", "both"])("keeps the main entrance private with a token in the %s", async location => {
    const { link, site, reader, main } = await board("private");
    const view = await link("view");
    const request = visit(location === "URL" ? reader : view.as(reader), location === "header" ? "" : "?share=" + view.token);
    expect((await resolveCommentAccess(request, site, view.scope)).canReadArtifact).toBe(true);
    expect(grants(await resolveCommentAccess(request, site, main))).toEqual([]);
    await expect(requireCommentAccess(request, site, main)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("opening a view link leaves only the independent public discussion available", async () => {
    const { site, reader, main, link } = await board("public");
    const view = await link("view"), request = visit(view.as(reader));
    expect(describeCommentPermissions(await resolveCommentAccess(request, site, view.scope)).canRead).toBe(false);
    expect(describeCommentPermissions(await requireCommentAccess(request, site, main)).canCreate).toBe(true);
  });
});

describe("Returning by a link after a newer version", () => {
  /** A person who wrote through a link that follows the newest version, and what opens for them after version 2. */
  async function returned(policy: SharePolicy = "public", mode: "comment" | "edit" = "comment") {
    const b = await board("private"), link = await b.link(mode, policy), { reader, site } = b;
    if (policy === "people") await sql("INSERT INTO share_grants(share_id,user_id,granted_at) VALUES($1,$2,$3)", [link.id, reader.id, Date.now()]);
    const signed = visit({ token: link.token, cookie: policy === "passcode"
      ? reader.cookie + "; " + (await buildPasscodeCookie(visit({ cookie: "" }), (await getShare(link.id))!)).split(";")[0] : reader.cookie });
    await rememberShareAccess(sql, signed, site, link.scope, reader.session);
    const newer = (await b.publish()).versionId;
    /** The discussion, the mail and inbox, the artifact and its preview must agree. */
    async function opens(versionId = newer, who: Visitor = reader, shareId = link.id) {
      const scope = { ...link.scope, versionId, entry: { kind: "share" as const, shareId } }, now = (await getSiteBySlug(site.slug))!;
      const answers = [describeCommentPermissions(await resolveCommentAccess(visit(who), now, scope)).canRead];
      if (shareId === link.id) answers.push(await canReadVersion(visit(who), now, versionId), Boolean(await authorizePreview(visit(who, "?v=" + versionId), now, null)));
      if (who === reader) answers.push(describeCommentPermissions(await resolveCommentRecipientAccess(now, scope, reader.id)).canRead);
      expect(new Set(answers).size, JSON.stringify(answers)).toBe(1);
      return answers[0];
    }
    const comesBack = async () => returnsByLink((await getSiteBySlug(site.slug))!, reader.session);
    return { ...b, another: b.link, link, newer, opens, comesBack };
  }

  it.each([["public", "comment"], ["passcode", "comment"], ["login", "comment"], ["people", "comment"], ["public", "edit"]] as const)(
    "opens the newest version to someone who wrote in the one before (%s, %s)", async (policy, mode) => {
      const { opens, comesBack, versionId, newer, link, reader, site } = await returned(policy, mode);
      expect(await opens()).toBe(true);
      expect(await comesBack()).toBe(true);
      expect((await resolveCommentAccess(visit(reader), site, { ...link.scope, versionId: newer })).shareMode).toBe(mode);
      expect(await opens(versionId), "a version the link no longer shows").toBe(false);
    });

  it("opens the official version as well, and nothing between", async () => {
    const { opens, versionId, newer, publish, site } = await returned();
    await sql("UPDATE sites SET official_version_id=$1 WHERE id=$2", [versionId, site.id]);
    const newest = (await publish()).versionId;
    expect([await opens(versionId), await opens(newer), await opens(newest)]).toEqual([true, false, true]);
  });

  it("keeps a link with a fixed version to that version", async () => {
    const { link, reader, publish, site, versionId } = await board("private");
    const fixed = await link("comment", "public", versionId);
    await rememberShareAccess(sql, visit(fixed.as(reader)), site, fixed.scope, reader.session);
    const newer = (await publish()).versionId, now = (await getSiteBySlug(site.slug))!;
    const read = async (version: string) => (await resolveCommentAccess(visit(reader), now, { ...fixed.scope, versionId: version })).canReadArtifact;
    expect([await read(versionId), await read(newer)]).toEqual([true, false]);
    expect([await canReadVersion(visit(reader), now, versionId), await canReadVersion(visit(reader), now, newer)]).toEqual([true, false]);
    expect(await returnsByLink(now, reader.session)).toBe(true);
  });

  const change = (text: string) => async ({ link }: Awaited<ReturnType<typeof returned>>) => { await sql(text, [link.id]); };
  const receipts = "UPDATE share_access_receipts SET ";
  it.each<[string, (b: Awaited<ReturnType<typeof returned>>) => Promise<unknown>]>([
    ["the link is revoked", ({ link }) => revokeShare(link.id)],
    ["the link has expired", change("UPDATE site_shares SET expires_at=1 WHERE id=$1")],
    ["the link only shows the artifact", change("UPDATE site_shares SET mode='view' WHERE id=$1")],
    ["the rules of the link changed", change("UPDATE site_shares SET access_revision=access_revision+1 WHERE id=$1")],
    ["the link was fixed to the older version", ({ link, versionId }) => sql("UPDATE site_shares SET version_id=$2 WHERE id=$1", [link.id, versionId])],
    ["the visit is too long ago", ({ reader }) => sql(receipts + "expires_at=1 WHERE user_id=$1", [reader.id])],
    ["the visit was revoked", ({ reader }) => sql(receipts + "revoked_at=1 WHERE user_id=$1", [reader.id])],
    ["the artifact moved to another workspace", ({ reader }) => sql(receipts + "tenant_id='anonymous' WHERE user_id=$1", [reader.id])],
    ["the artifact is taken down", ({ site }) => sql("UPDATE sites SET taken_down_at=1 WHERE id=$1", [site.id])],
  ])("refuses the newest version when %s", async (_, end) => {
    const b = await returned();
    expect(await b.opens()).toBe(true);
    await end(b);
    expect(await b.opens()).toBe(false);
  });

  it("refuses a disabled account, somebody else, another link and a wrong token", async () => {
    const { opens, link: { token }, reader, site, newer, another } = await returned();
    const other = (await another()).id, stranger = await account();
    expect(await opens(newer, stranger)).toBe(false);
    expect(await opens(newer, {})).toBe(false);
    expect(await opens(newer, reader, other)).toBe(false);
    expect(await opens(newer, { ...reader, token: token + "x" })).toBe(false);
    const shown = (await getSiteBySlug(site.slug))!;
    expect(await receiptShare(shown, newer, reader.id)).not.toBeNull();
    await sql("UPDATE users SET disabled_at=1 WHERE id=$1", [reader.id]);
    expect(await receiptShare(shown, newer, reader.id)).toBeNull();
  });

  it.each([null, "viewer", "editor"] as const)("can be mentioned in the newer version only after writing there (role %s)", async role => {
    const { reader, link, newer, start, answer, site } = await returned();
    const scope = { ...link.scope, versionId: newer }, other = await account();
    if (role) await putUserSiteRole(sql, site.id, reader.id, role, null);
    const { thread } = await start(link.as(other), scope);
    const mentionable = async () => mayMention(sql, mentionAudience((await getSiteBySlug(site.slug))!, scope, { userId: other.id }), reader.id);
    expect(await mentionable()).toBe(false);
    await answer(thread, reader);
    expect(await mentionable()).toBe(true);
    await revokeShare(link.id);
    expect(await mentionable()).toBe(false);
  });

  it("lists for an editor what others wrote through the link in the newest version", async () => {
    const { reader, site, link, newer, start } = await returned();
    await putUserSiteRole(sql, site.id, reader.id, "editor", null);
    const scope = { ...link.scope, versionId: newer };
    const { thread } = await start(link.as(await account()), scope);
    const listed = async () => {
      const now = (await getSiteBySlug(site.slug))!, { params, bind } = parameters();
      const { where } = await visibleSpaces(sql, discussionViewer(visit(reader), now, reader.session), bind, { siteId: site.id, versionId: newer, entry: { kind: "main" } }, "aggregate");
      return (await sql(`SELECT t.id FROM comment_threads t JOIN comment_spaces s ON s.id=t.space_id WHERE ${where}`, params)).map(row => row.id);
    };
    expect(await listed()).toEqual([thread]);
    await revokeShare(link.id);
    expect(await listed()).toEqual([]);
  });
});

describe("Who the link admits", () => {
  it.each(["comment", "edit"] as const)("an unsigned %s visitor gets read access alone", async mode => {
    const { link, site } = await board("private");
    const { token, scope } = await link(mode);
    expect(grants(await resolveCommentAccess(visit({ token }), site, scope))).toEqual(["canRead", "canReadArtifact"]);
  });

  for (const policy of ["public", "passcode", "login", "people"] as const) {
    it.each([true, false])(`${policy} agrees with the artifact before any grant (signed in %s)`, async signedIn => {
      const { link, read, signed } = await invitation(policy);
      const request = signedIn ? signed : visit({ cookie: "", token: link.token });
      const allowed = policy === "public" || (policy === "login" && signedIn);
      expect((await resolveShareAccess(request, link.token)).ok).toBe(allowed);
      expect(describeCommentPermissions(await read(request)).canRead).toBe(allowed);
    });
  }

  it("keeps passcode and verified email grants separate for one reader", async () => {
    const { read, link, reader, another, site } = await invitation("passcode");
    expect((await read()).shareMode).toBeNull();
    const grant = await buildPasscodeCookie(visit({ cookie: "" }), (await getShare(link.id))!);
    expect((await read(visit({ token: link.token, cookie: reader.cookie + "; " + grant.split(";")[0] }))).shareMode).toBe("comment");

    const people = await another("comment", "people");
    const check = () => resolveCommentAccess(visit(people.as(reader)), site, people.scope);
    expect((await check()).shareMode).toBeNull();
    await sql("INSERT INTO share_grants(share_id,email,granted_at) VALUES($1,$2,$3)", [people.id, reader.user.email!, Date.now()]);
    expect((await check()).shareMode).toBe("comment");
    await sql("UPDATE users SET email_verified=FALSE WHERE id=$1", [reader.id]);
    expect((await check()).shareMode).toBeNull();
  });

  it("refuses an unrecognised policy", async () => {
    const { signed, link } = await invitation();
    const row = { ...link.share, passcodeHash: null, tokenHash: hashToken(link.token), policy: "future" as SharePolicy };
    expect((await sharePolicyAccess(signed, row)).ok).toBe(false);
  });
});

describe("Authority can change during the visit", () => {
  it("rechecks membership, takedown, tenant status and sign-out on one site", async () => {
    const { site, reader, main, author } = await board("private");
    const role = async () => (await resolveCommentAccess(visit(reader), site, main, reader.session)).accountRole;
    await putUserSiteRole(sql, site.id, reader.id, "editor", null);
    expect((await resolveCommentAccess(visit(reader), site, main)).accountRole).toBe("editor");
    await rbacTransaction(async q => {
      await q("DELETE FROM role_bindings WHERE subject_user_id=$1 AND resource_site_id=$2", [reader.id, site.id]);
      expect(await role()).toBeNull();
    });

    await sql("UPDATE sites SET taken_down_at=$1 WHERE id=$2", [Date.now(), site.id]);
    for (const session of [undefined, author.session]) {
      const facts = await resolveCommentAccess(visit(author), site, main, session);
      expect(describeCommentPermissions(facts)).toMatchObject({ canRead: true, canCreate: false, canReply: false });
    }
    await sql("UPDATE tenants SET disabled_at=$1 WHERE id=$2", [Date.now(), site.tenantId]);
    try { expect(grants(await resolveCommentAccess(visit(author), site, main))).toEqual([]); }
    finally { await sql("UPDATE tenants SET disabled_at=NULL WHERE id=$1", [site.tenantId]); }
    await sql("UPDATE sessions SET revoked_at=$1 WHERE id=$2", [Date.now(), author.session.id]);
    await expect(resolveCommentAccess(visit(author), site, main, author.session)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("limits a read-only delegation even for the owner", async () => {
    const { site, author, main } = await board();
    const session = { ...author.session, scopes: ["artifacts:read"] };
    const facts = await resolveCommentAccess(visit(author), site, main, session);
    expect(describeCommentPermissions(facts)).toMatchObject({ canRead: true, canCreate: false, canReply: false });
  });
});

describe("After a second publication", () => {
  it.each(["edit", "comment"] as const)("a pinned %s link stays on its original file", async mode => {
    const { versionId, link, publish, reader, site } = await board("private");
    const fixed = await link(mode, "public", versionId);
    const next = await publish(), request = visit(fixed.as(reader));
    expect(describeCommentPermissions(await requireCommentAccess(request, site, fixed.scope)).canCreate).toBe(true);
    const moved = { ...fixed.scope, versionId: next.versionId };
    expect((await resolveCommentAccess(request, site, moved)).canReadArtifact).toBe(false);
    await expect(requireCommentAccess(request, site, moved)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("a rolling link includes an older official file only during its designation", async () => {
    const { versionId, site, main, publish, link, signed, read, reader, author, another } = await invitation();
    const pinned = await another("comment", "public", versionId);
    const fixed = visit(pinned.as(reader));
    const latest = await publish();
    expect((await read()).canReadArtifact).toBe(false);
    await sql("UPDATE sites SET official_version_id=$1 WHERE id=$2", [versionId, site.id]);
    expect(describeCommentPermissions(await read()).canCreate).toBe(true);
    const current = { ...link.scope, versionId: latest.versionId };
    expect(describeCommentPermissions(await requireCommentAccess(signed, site, current)).canCreate).toBe(true);
    expect((await resolveCommentAccess(signed, site, main)).canReadMainArtifact).toBe(false);
    await sql("UPDATE sites SET official_version_id=NULL WHERE id=$1", [site.id]);
    expect((await read()).canReadArtifact).toBe(false);
    expect((await resolveCommentAccess(fixed, site, { ...pinned.scope, versionId: latest.versionId })).canReadArtifact).toBe(false);
    await sql("UPDATE sites SET visibility='public', official_version_id=$1 WHERE id=$2", [versionId, site.id]);
    expect(describeCommentPermissions(await requireCommentAccess(visit(reader), site, main)).canCreate).toBe(true);
    await sql("UPDATE sites SET official_version_id=NULL WHERE id=$1", [site.id]);
    expect((await read()).canReadArtifact).toBe(false);
    expect(describeCommentPermissions(await requireCommentAccess(fixed, site, pinned.scope)).canRead).toBe(true);
    const history = await requireCommentAccess(visit(reader), site, main);
    expect(history.canReadArtifact).toBe(false);
    expect(describeCommentPermissions(history)).toMatchObject({ canRead: true, canCreate: false, canReply: true });
    expect(describeCommentPermissions(await requireCommentAccess(visit(author), site, main)).canCreate).toBe(true);
  });
});
