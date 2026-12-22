import { describe, expect, it } from "vitest";
import { rbacQuery as sql, rbacTransaction } from "@/lib/db";
import { getShare } from "@/lib/db-shares";
import { rememberShareAccess } from "@/lib/notifications/receipts";
import { requireCommentAccess, resolveCommentAccess, resolveCommentRecipientAccess } from "@/lib/comments/access";
import { describeCommentPermissions, type CommentAccessFacts } from "@/lib/comments/permissions";
import { buildPasscodeCookie, hashToken, resolveShareAccess, sharePolicyAccess } from "@/lib/share";
import type { SharePolicy } from "@/lib/types";
import { board as discussion, origin, type Visitor } from "./fixtures/discussion";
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
