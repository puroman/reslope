import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  commentAggregateQuerySchema, commentListQuerySchema, commentPaginationSchema, createCommentSchema,
  editCommentSchema, previewCommentEventSchema, type CommentScope,
} from "@reslope/contracts/discussions/contracts";
import { canActOnComment, describeCommentPermissions, sameCommentScope, type CommentAccessFacts } from "@/lib/comments/permissions";
import { parseCreateComment } from "@/lib/comments/validation";
import { ROLE_PERMISSIONS } from "./role-catalog";

const main: CommentScope = { entry: { kind: "main" }, siteId: "atlas", versionId: "edition-four" };
const link: CommentScope = { ...main, entry: { kind: "share", shareId: "surveyors" } };
const document = { filePath: "plates/west.html", schemaVersion: 1, kind: "document" };
const request = { clientRequestId: randomUUID(), body: "  Check elevation\n", anchor: document, scope: main };

describe("Listing threads", () => {
  it("defaults both kinds of page to thirty, with decimal query strings accepted", () => {
    expect(commentPaginationSchema.parse({})).toEqual({ limit: 30 });
    expect(commentAggregateQuerySchema.parse({})).toEqual({ limit: 30 });
    for (const limit of ["10", "100"]) {
      expect(commentListQuerySchema.parse({ versionId: main.versionId, limit }).limit).toBe(Number(limit));
    }
  });
  it.each(["", null, true, false, "1.5", "1e2", "2.1", "2e1", "101", 101, 0, 1.5, 3.5])("refuses page size %j", limit => {
    expect(commentPaginationSchema.safeParse({ limit }).success).toBe(false);
  });
  it("limits the cursor to 2048 characters", () => {
    expect(commentPaginationSchema.safeParse({ cursor: "c".repeat(2049) }).success).toBe(false);
  });
  it.each([{}, { versionId: main.versionId, status: "closed" }, { versionId: main.versionId, status: "other" }])("refuses an invalid version or status %j", query => {
    expect(commentListQuerySchema.safeParse(query).success).toBe(false);
  });
  it("cannot combine main with a specific share", () => {
    expect(commentAggregateQuerySchema.safeParse({ entry: "main", shareId: "review" }).success).toBe(false);
  });
});

describe("What the author can supply", () => {
  it.each([
    ["impersonation", { authorUserId: "other" }], ["access token", { token: "secret" }], ["empty version", { scope: { ...main, versionId: "" } }],
    ["invented context", { context: { html: "<script>" } }], ["invalid retry id", { clientRequestId: "not-a-uuid" }],
    ["whitespace", { body: "  " }], ["too much text", { body: "a".repeat(10_001) }],
  ] as const)("rejects %s", (_, change) => {
    expect(createCommentSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });
  it("requires a positive edit revision", () => {
    expect(editCommentSchema.safeParse({ body: "Updated", expectedRevision: 0 }).success).toBe(false);
  });
  const path = (filePath: string, packaged = false) => parseCreateComment({ ...request, anchor: { ...document, filePath } }, packaged);
  it("canonicalizes separators and trims the message", () => {
    expect(path("./plates\\west.html")).toMatchObject({ body: "Check elevation", anchor: document });
  });
  it.each(["../secret", "/secret", "a/../../secret", "a\0b", ".git/config", "node_modules/a", "a//b", "x".repeat(256), ".git/report.html"])(
    "refuses unsafe path %j", value => expect(() => path(value)).toThrow());
  it("allows evidence validation to decide a package name", () => {
    expect(path(".git/report.html", true).anchor.filePath).toBe(".git/report.html");
  });
  it("even package evidence cannot traverse up", () => {
    expect(() => path("../escape", true)).toThrow();
  });
});

describe("Page locations", () => {
  const box = { x: 0, y: 0, width: 1, height: 1 };
  const pdf = (page: number, rect = box) => ({ ...document, kind: "pdf", filePath: "book.pdf", page, region: { kind: "rect", rect } });
  it.each([
    { ...document, kind: "html", selector: ".peak", viewport: { width: 960, height: 480 }, quote: { exact: "Summit" } },
    { ...document, kind: "image", filePath: "tile.png", region: { kind: "point", point: { x: 1, y: 0 } } },
    { ...document, kind: "image", filePath: "file", region: { kind: "point", point: { x: 0, y: 1 } } },
    { ...document, kind: "html", filePath: "file", selector: "#summary", viewport: { width: 1280, height: 720 }, quote: { exact: "Summary" } },
    { ...pdf(1, { x: 0.1, y: 0.2, width: 0.5, height: 0.6 }), filePath: "file" },
    pdf(1),
  ])("keeps a valid location %j", anchor => expect(parseCreateComment({ ...request, anchor }).anchor).toEqual(anchor));
  it("pages start at one", () => expect(createCommentSchema.safeParse({ ...request, anchor: pdf(0) }).success).toBe(false));
  it.each([{ x: -1 }, { x: 0.9, width: 0.2 }, { y: 0.1 }, { width: 0 }, { height: 0 }, { x: NaN }])("rejects an invalid rectangle %j", patch => {
    expect(createCommentSchema.safeParse({ ...request, anchor: pdf(1, { ...box, ...patch }) }).success).toBe(false);
  });
});

describe("Selection messages from the preview", () => {
  const selection = { type: "selected", anchor: document };
  const packet = { protocol: "artifact-comments", channelId: randomUUID(), schemaVersion: 1, scope: main, event: selection };
  it.each([selection, { ...selection, position: { x: 50, y: 100 } }, { type: "located", threadId: "pine", outcome: "missing" }])(
    "accepts %j", event => expect(previewCommentEventSchema.parse({ ...packet, event }).event).toEqual(event));
  it.each([NaN, Infinity, "50"])("requires finite numeric coordinates, received %s", x => {
    const event = { ...selection, position: { x, y: 100 } };
    expect(previewCommentEventSchema.safeParse({ ...packet, event }).success).toBe(false);
  });
  it.each([{ schemaVersion: 2 }, { protocol: "other" }, { event: { ...selection, body: "injected" } }])(
    "rejects an incompatible envelope %j", fields => expect(previewCommentEventSchema.safeParse({ ...packet, ...fields }).success).toBe(false));
});

function viewer(overrides: Partial<CommentAccessFacts> = {}): CommentAccessFacts {
  const role = overrides.managementRole ?? overrides.accountRole;
  return {
    userId: "pat", accountRole: null, managementRole: null, permissions: role ? ROLE_PERMISSIONS[role] : [],
    canReadArtifact: true, canReadMainArtifact: true, canWriteArtifactDiscussion: true,
    scope: main, mainPolicy: "login", shareMode: null, ...overrides,
  };
}
const other = { scope: main, threadCreatorId: "lee", messageAuthorId: "lee" };

describe("Opening an entrance", () => {
  it.each(["comment", "view", "edit"] as const)("a %s link alone never opens main", shareMode => {
    const access = viewer({ shareMode });
    expect(describeCommentPermissions(access).canRead).toBe(true);
    expect(describeCommentPermissions({ ...access, canReadMainArtifact: false })).toMatchObject({ canRead: false, canCreate: false });
  });
  it.each([{ userId: null }, { mainPolicy: "off" }, { mainPolicy: "members" }, { accountRole: "owner", canReadArtifact: false }] as const)(
    "denies the legacy main entrance for %j", patch => expect(describeCommentPermissions(viewer(patch)).canRead).toBe(false));
  it("admits signed-in readers under login and editors under members", () => {
    expect(describeCommentPermissions(viewer()).canCreate).toBe(true);
    expect(describeCommentPermissions(viewer({ accountRole: "editor", mainPolicy: "members" })).canCreate).toBe(true);
  });
  it.each(["tenant-admin", "platform-admin"] as const)("denial of the artifact overrides %s", managementRole => {
    const access = viewer({ managementRole });
    expect(describeCommentPermissions(access)).toMatchObject({ canAggregate: true, canModerate: true });
    expect(Object.values(describeCommentPermissions({ ...access, canReadArtifact: false }))).not.toContain(true);
  });
  it.each([{ accountRole: "owner" }, { managementRole: "platform-admin" }, { scope: link, shareMode: "edit" }, { scope: link, shareMode: "comment" }] as const)(
    "grants no write rights without an identity %j", role => {
      const actor = viewer({ ...role, userId: null });
      const rights = describeCommentPermissions(actor);
      expect(rights).toMatchObject({ canReply: false, canCreate: false, canModerate: false, canResolveAny: false });
      if (actor.scope === link) expect(rights).toMatchObject({ canRead: true, canAggregate: false });
      expect(canActOnComment(actor, "resolve", { scope: actor.scope, threadCreatorId: "pat" })).toBe(false);
    });
  it.each(["view", null] as const)("membership cannot upgrade a %s share", shareMode => {
    expect(describeCommentPermissions(viewer({ scope: link, accountRole: "commenter", shareMode }))).toMatchObject({ canRead: false, canCreate: false });
  });
});

describe("Acting on one message or thread", () => {
  it.each([null, "view"] as const)("the owner can moderate a %s link without posting there", shareMode => {
    const owner = viewer({ scope: link, accountRole: "owner", shareMode });
    expect(describeCommentPermissions(owner)).toMatchObject({ canRead: true, canAggregate: true, canManageSettings: true,
      canModerate: true, canResolveAny: true, canCreate: false, canReply: false });
    const target = { ...other, scope: link };
    expect(canActOnComment(owner, "resolve", target)).toBe(true);
    expect(canActOnComment(owner, "delete", target)).toBe(true);
    expect(canActOnComment(owner, "edit", { ...target, messageAuthorId: "pat" })).toBe(false);
  });
  it.each([main, { ...link, siteId: "lake" }, { ...link, versionId: "old" },
    { ...link, entry: { kind: "share" as const, shareId: "guests" } }])("blocks owner deletion outside this scope %j", scope => {
    expect(sameCommentScope(link, scope)).toBe(false);
    expect(canActOnComment(viewer({ scope: link, accountRole: "owner" }), "delete", { ...other, scope, threadCreatorId: "pat" })).toBe(false);
  });
  it("an edit link leaves resolution of another person's thread to a permanent editor", () => {
    const target = { ...other, scope: link };
    const visitor = viewer({ scope: link, shareMode: "edit" });
    const editor = viewer({ scope: link, shareMode: "edit", accountRole: "editor" });
    expect(describeCommentPermissions(visitor).canAggregate).toBe(false);
    expect(canActOnComment(visitor, "resolve", target)).toBe(false);
    expect(canActOnComment(visitor, "reopen", { ...target, threadCreatorId: "pat" })).toBe(true);
    expect(describeCommentPermissions(editor).canAggregate).toBe(true);
    expect(canActOnComment(editor, "resolve", target)).toBe(true);
  });
  it.each([
    ["edit", null, "lee", true, false, false], ["delete", null, "lee", true, false, false],
    ["edit", null, "pat", true, false, true], ["edit", null, "pat", false, false, false],
    ["edit", "site-admin", "lee", true, false, false], ["delete", "site-admin", "lee", true, false, true],
    ["delete", "site-admin", "lee", true, true, false],
  ] as const)("%s by %s on %s's message, write %s deleted %s", (action, accountRole, messageAuthorId, canWriteArtifactDiscussion, messageDeleted, allowed) => {
    const actor = viewer({ accountRole, canWriteArtifactDiscussion });
    expect(canActOnComment(actor, action, { ...other, messageAuthorId, messageDeleted })).toBe(allowed);
  });
});
