import { afterEach, expect, it } from "vitest";
import { revokeShare } from "./fixtures/stored";
import { resolveCommentAccess } from "@/lib/comments/access";
import { canActOnComment, describeCommentPermissions, type CommentAccessFacts } from "@/lib/comments/permissions";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import type { ResourceRole, ShareMode } from "@/lib/rbac";
import { mintSession } from "@/lib/session";
import { hashToken } from "@/lib/share";
import { createSite } from "@/lib/sites";
import type { Visibility } from "@/lib/types";
import { ROLE_PERMISSIONS } from "./role-catalog";
import { putUserSiteRole } from "./site-role";

afterEach(closeDbForTests);

/** Read, Create, rePly, Aggregate, Settings, Moderate, resolVe any. */
function letters(facts: CommentAccessFacts) {
  const p = describeCommentPermissions(facts);
  return [p.canRead && "R", p.canCreate && "C", p.canReply && "P", p.canAggregate && "A", p.canManageSettings && "S", p.canModerate && "M", p.canResolveAny && "V"]
    .filter(Boolean).join("") || "-";
}

const people = {
  anonymous: null, reader: "none", viewer: "viewer", commenter: "commenter", editor: "editor", "site-admin": "site-admin",
  owner: "owner", "tenant-admin": "tenant-admin", "platform-admin": "platform-admin",
} as const;
type Person = keyof typeof people;
const scope = { siteId: "s", versionId: "v", entry: { kind: "main" as const } };
const shareScope = { ...scope, entry: { kind: "share" as const, shareId: "h" } };

function factsFor(person: Person, extra: Partial<CommentAccessFacts>): CommentAccessFacts {
  const role = people[person], management = role === "tenant-admin" || role === "platform-admin" ? role : null;
  const accountRole = role && role !== "none" && !management ? role as ResourceRole : null;
  return {
    scope, userId: role ? "me" : null, canReadArtifact: true, canReadMainArtifact: true, canReadMainDiscussion: true,
    canWriteArtifactDiscussion: Boolean(role), accountRole, managementRole: management,
    permissions: role && role !== "none" ? ROLE_PERMISSIONS[role] : [], mainPolicy: "login", readerAccess: false, shareMode: null, ...extra,
  };
}

const conditions: [string, Partial<CommentAccessFacts>][] = [
  ...(["login", "members", "off"] as const).flatMap(mainPolicy => [false, true].flatMap(readerAccess => ([
    ["current", {}], ["older version", { canReadArtifact: false, canReadMainArtifact: false }],
    ["no access", { canReadArtifact: false, canReadMainArtifact: false, canReadMainDiscussion: false }],
    ["read-only", { canWriteArtifactDiscussion: false }],
  ] as [string, Partial<CommentAccessFacts>][]).map(([reach, extra]): [string, Partial<CommentAccessFacts>] =>
    [`main ${mainPolicy}${readerAccess ? "+readers" : ""}, ${reach}`, { mainPolicy, readerAccess, ...extra }]))),
  ...([null, "view", "comment", "edit"] as (ShareMode | null)[]).flatMap(shareMode => [true, false].map((canReadArtifact): [string, Partial<CommentAccessFacts>] =>
    [`share ${shareMode ?? "closed"}, ${canReadArtifact ? "open" : "no access"}`, { scope: shareScope, shareMode, canReadArtifact }])),
  ["share comment, read-only", { scope: shareScope, shareMode: "comment", canWriteArtifactDiscussion: false }],
];

it("gives every role the same permissions in every state of a discussion", () => {
  const table = conditions.map(([name, extra]) => `${name}: ${(Object.keys(people) as Person[]).map(person => letters(factsFor(person, extra))).join(" ")}`);
  expect(table).toMatchInlineSnapshot(`
    [
      "main login, current: - RCP RCP RCP RCPASMV RCPASMV RCPASMV RCPASMV RCPASMV",
      "main login, older version: - RP RP RP RPMV RPMV RPMV RPMV RPMV",
      "main login, no access: - - - - - - - - -",
      "main login, read-only: - R R R RA RA RA RA RA",
      "main login+readers, current: R RCP RCP RCP RCPASMV RCPASMV RCPASMV RCPASMV RCPASMV",
      "main login+readers, older version: R RP RP RP RPMV RPMV RPMV RPMV RPMV",
      "main login+readers, no access: - - - - - - - - -",
      "main login+readers, read-only: R R R R RA RA RA RA RA",
      "main members, current: - - - RCP RCPASMV RCPASMV RCPASMV RCPASMV RCPASMV",
      "main members, older version: - - - RP RPMV RPMV RPMV RPMV RPMV",
      "main members, no access: - - - - - - - - -",
      "main members, read-only: - - - R RA RA RA RA RA",
      "main members+readers, current: - - - RCP RCPASMV RCPASMV RCPASMV RCPASMV RCPASMV",
      "main members+readers, older version: - - - RP RPMV RPMV RPMV RPMV RPMV",
      "main members+readers, no access: - - - - - - - - -",
      "main members+readers, read-only: - - - R RA RA RA RA RA",
      "main off, current: - - - - RCPASMV RCPASMV RCPASMV RCPASMV RCPASMV",
      "main off, older version: - - - - RPMV RPMV RPMV RPMV RPMV",
      "main off, no access: - - - - - - - - -",
      "main off, read-only: - - - - RA RA RA RA RA",
      "main off+readers, current: R R R R RASMV RASMV RASMV RASMV RASMV",
      "main off+readers, older version: R R R R RMV RMV RMV RMV RMV",
      "main off+readers, no access: - - - - - - - - -",
      "main off+readers, read-only: R R R R RA RA RA RA RA",
      "share closed, open: - - - - RASMV RASMV RASMV RASMV RASMV",
      "share closed, no access: - - - - - - - - -",
      "share view, open: - - - - RASMV RASMV RASMV RASMV RASMV",
      "share view, no access: - - - - - - - - -",
      "share comment, open: R RCP RCP RCP RCPASMV RCPASMV RCPASMV RCPASMV RCPASMV",
      "share comment, no access: - - - - - - - - -",
      "share edit, open: R RCP RCP RCP RCPASMV RCPASMV RCPASMV RCPASMV RCPASMV",
      "share edit, no access: - - - - - - - - -",
      "share comment, read-only: R R R R RA RA RA RA RA",
    ]
  `);
});

it("limits actions on one comment to its author, the thread's author and moderators", () => {
  const cases: [string, Parameters<typeof canActOnComment>[2]][] = [
    ["own", { scope, threadCreatorId: "me", messageAuthorId: "me" }], ["another's", { scope, threadCreatorId: "x", messageAuthorId: "x" }],
    ["reply in own thread", { scope, threadCreatorId: "me", messageAuthorId: "x" }], ["own, deleted", { scope, threadCreatorId: "me", messageAuthorId: "me", messageDeleted: true }],
    ["own, other share", { scope: shareScope, threadCreatorId: "me", messageAuthorId: "me" }],
  ];
  const table = ([["login", {}], ["off+readers", { mainPolicy: "off", readerAccess: true }], ["read-only", { canWriteArtifactDiscussion: false }]] as [string, Partial<CommentAccessFacts>][])
    .flatMap(([state, extra]) => cases.map(([name, target]) => `${state}, ${name}: ${(Object.keys(people) as Person[]).map(person =>
      (["edit", "delete", "resolve", "reopen"] as const).filter(action => canActOnComment(factsFor(person, extra), action, target)).map(action => action[0] === "r" ? action[2] : action[0]).join("") || "-").join(" ")}`));
  expect(table).toMatchInlineSnapshot(`
    [
      "login, own: - edso edso edso edso edso edso edso edso",
      "login, another's: - - - - dso dso dso dso dso",
      "login, reply in own thread: - so so so dso dso dso dso dso",
      "login, own, deleted: - so so so so so so so so",
      "login, own, other share: - - - - - - - - -",
      "off+readers, own: - - - - dso dso dso dso dso",
      "off+readers, another's: - - - - dso dso dso dso dso",
      "off+readers, reply in own thread: - - - - dso dso dso dso dso",
      "off+readers, own, deleted: - - - - so so so so so",
      "off+readers, own, other share: - - - - - - - - -",
      "read-only, own: - - - - - - - - -",
      "read-only, another's: - - - - - - - - -",
      "read-only, reply in own thread: - - - - - - - - -",
      "read-only, own, deleted: - - - - - - - - -",
      "read-only, own, other share: - - - - - - - - -",
    ]
  `);
});

it("resolves the same permissions from stored roles, visibility and links", async () => {
  const origin = "https://comments.example";
  const identity = async () => {
    const user = await upsertUser({ authProvider: "permissions", providerSubject: createId("sub"), email: `${createId("mail")}@example.com`, emailVerified: true });
    return { id: user.id, cookie: (await mintSession(new Request(origin), user.id)).cookie.split(";")[0] };
  };
  const owner = await identity();
  const members: [string, { id: string; cookie: string } | null][] = [["anonymous", null], ["reader", await identity()]];
  const { site } = await createSite({ mode: "paste", html: "<p>Review</p>" }, { ownerId: owner.id });
  for (const role of ["viewer", "commenter", "editor", "admin"] as const) {
    const person = await identity();
    await putUserSiteRole(rbacQuery, site.id, person.id, role, null);
    members.push([role, person]);
  }
  members.push(["owner", owner]);
  const row = async (target: typeof scope | typeof shareScope, token?: string) => (await Promise.all(members.map(async ([, person]) => letters(await resolveCommentAccess(
    new Request(origin, { headers: { cookie: person?.cookie ?? "", ...(token ? { "x-artifact-share": token } : {}) } }), site, target))))).join(" ");
  const main = { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" as const } };
  const table: string[] = [];
  for (const visibility of ["private", "unlisted", "public"] as Visibility[]) {
    await rbacQuery("UPDATE sites SET visibility=$2 WHERE id=$1", [site.id, visibility]);
    for (const readers of [0, 1]) for (const policy of ["login", "members", "off"]) {
      await rbacQuery("UPDATE site_comment_settings SET main_policy=$2,reader_access=$3 WHERE site_id=$1", [site.id, policy, readers]);
      table.push(`${visibility}, ${policy}${readers ? "+readers" : ""}: ${await row(main)}`);
    }
  }
  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  for (const mode of ["view", "comment", "edit"] as const) for (const policy of ["public", "login", "people"] as const) {
    const token = createId("token"), shareId = createId("shr");
    await createShare({ id: shareId, siteId: site.id, tokenHash: hashToken(token), createdBy: owner.id, mode, policy, passcodeHash: null, label: null, createdAnonId: null, expiresAt: null, versionId: null });
    const entry = { ...main, entry: { kind: "share" as const, shareId } };
    table.push(`${mode} link for ${policy}: ${await row(entry, token)}`, `${mode} link for ${policy}, not presented: ${await row(entry)}`);
    await revokeShare(shareId);
    table.push(`${mode} link for ${policy}, revoked: ${await row(entry, token)}`);
  }
  expect(table).toMatchInlineSnapshot(`
    [
      "private, login: - - RCP RCP RCPASMV RCPASMV RCPASMV",
      "private, members: - - - RCP RCPASMV RCPASMV RCPASMV",
      "private, off: - - - - RCPASMV RCPASMV RCPASMV",
      "private, login+readers: - - RCP RCP RCPASMV RCPASMV RCPASMV",
      "private, members+readers: - - - RCP RCPASMV RCPASMV RCPASMV",
      "private, off+readers: - - R R RASMV RASMV RASMV",
      "unlisted, login: - RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "unlisted, members: - - - RCP RCPASMV RCPASMV RCPASMV",
      "unlisted, off: - - - - RCPASMV RCPASMV RCPASMV",
      "unlisted, login+readers: R RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "unlisted, members+readers: - - - RCP RCPASMV RCPASMV RCPASMV",
      "unlisted, off+readers: R R R R RASMV RASMV RASMV",
      "public, login: - RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "public, members: - - - RCP RCPASMV RCPASMV RCPASMV",
      "public, off: - - - - RCPASMV RCPASMV RCPASMV",
      "public, login+readers: R RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "public, members+readers: - - - RCP RCPASMV RCPASMV RCPASMV",
      "public, off+readers: R R R R RASMV RASMV RASMV",
      "view link for public: - - - - RASMV RASMV RASMV",
      "view link for public, not presented: - - - - - RASMV RASMV",
      "view link for public, revoked: - - - - - RASMV RASMV",
      "view link for login: - - - - RASMV RASMV RASMV",
      "view link for login, not presented: - - - - - RASMV RASMV",
      "view link for login, revoked: - - - - - RASMV RASMV",
      "view link for people: - - - - - RASMV RASMV",
      "view link for people, not presented: - - - - - RASMV RASMV",
      "view link for people, revoked: - - - - - RASMV RASMV",
      "comment link for public: R RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "comment link for public, not presented: - - - - - RCPASMV RCPASMV",
      "comment link for public, revoked: - - - - - RASMV RASMV",
      "comment link for login: - RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "comment link for login, not presented: - - - - - RCPASMV RCPASMV",
      "comment link for login, revoked: - - - - - RASMV RASMV",
      "comment link for people: - - - - - RCPASMV RCPASMV",
      "comment link for people, not presented: - - - - - RCPASMV RCPASMV",
      "comment link for people, revoked: - - - - - RASMV RASMV",
      "edit link for public: R RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "edit link for public, not presented: - - - - - RCPASMV RCPASMV",
      "edit link for public, revoked: - - - - - RASMV RASMV",
      "edit link for login: - RCP RCP RCP RCPASMV RCPASMV RCPASMV",
      "edit link for login, not presented: - - - - - RCPASMV RCPASMV",
      "edit link for login, revoked: - - - - - RASMV RASMV",
      "edit link for people: - - - - - RCPASMV RCPASMV",
      "edit link for people, not presented: - - - - - RCPASMV RCPASMV",
      "edit link for people, revoked: - - - - - RASMV RASMV",
    ]
  `);
});
