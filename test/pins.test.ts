import { afterEach, describe, expect, it } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { readDirectory } from "@/lib/browse-service";
import { parseDirectoryQuery } from "@/lib/directory-query";
import { insertSiteWithVersion } from "@/lib/publication-service";
import type { Session } from "@/lib/types";
import {
  importLocalPins,
  isSitePinned,
  listPinnedSlugs,
  loadSiteParticipants,
  pinSiteForUser,
  unpinSiteForUser,
} from "@/lib/user-pins";

afterEach(closeDbForTests);

function fakeSession(userId: string): Session {
  return { userId } as Session;
}

describe("user pins & site participants", () => {
  it("pins, unpins, and imports local pins per user", async () => {
    const author = await upsertUser({
      authProvider: "test",
      providerSubject: createId("author"),
      email: "author@work.example",
      displayName: "Alex",
      avatarUrl: "https://example.com/alex.png",
    });
    const session = fakeSession(author.id);
    const req = new Request("https://example.test/");

    const idA = createId("s");
    const idB = createId("s");
    await insertSiteWithVersion(
      { id: idA, slug: idA, title: "Alpha", kind: "single", editToken: "tokA", ownerId: author.id, visibility: "private" },
      { id: createId("v"), siteId: idA, entry: "index.html", source: "upload", fileCount: 1, byteSize: 120 },
    );
    await insertSiteWithVersion(
      { id: idB, slug: idB, title: "Beta", kind: "folder", editToken: "tokB", ownerId: author.id, visibility: "public" },
      { id: createId("v"), siteId: idB, entry: "index.html", source: "upload", fileCount: 2, byteSize: 240 },
    );

    expect(await isSitePinned(author.id, idA)).toBe(false);
    expect(await pinSiteForUser(req, session, idA)).toEqual({ pinned: true });
    expect(await isSitePinned(author.id, idA)).toBe(true);
    expect(await listPinnedSlugs(author.id)).toEqual([idA]);

    const imported = await importLocalPins(req, session, [idA, idB]);
    expect(new Set(imported)).toEqual(new Set([idA, idB]));

    await unpinSiteForUser(author.id, idA);
    expect(await isSitePinned(author.id, idA)).toBe(false);
    expect(await listPinnedSlugs(author.id)).toEqual([idB]);
  });

  it("loads deduplicated participants ordered as author -> committer -> commenter", async () => {
    const author = await upsertUser({
      authProvider: "test",
      providerSubject: createId("author"),
      email: "alex@work.example",
      displayName: "Alex",
      avatarUrl: "https://example.com/alex.png",
    });
    const committer = await upsertUser({
      authProvider: "test",
      providerSubject: createId("committer"),
      email: "dana@work.example",
      displayName: "Dana",
      avatarUrl: null,
    });
    const commenter = await upsertUser({
      authProvider: "test",
      providerSubject: createId("commenter"),
      email: "leo@work.example",
      displayName: "Leo",
      avatarUrl: null,
    });

    const siteId = createId("s");
    const verId = createId("v");
    await insertSiteWithVersion(
      { id: siteId, slug: siteId, title: "Design Review", kind: "single", editToken: "tok", ownerId: author.id, visibility: "private" },
      { id: verId, siteId, entry: "index.html", source: "upload", fileCount: 1, byteSize: 120 },
    );

    const now = Date.now();
    await rbacQuery(
      `INSERT INTO audit_log (id, site_id, version_id, action, editor_kind, actor_user_id, created_at)
       VALUES ($1, $2, $3, 'edit', 'web', $4, $5)`,
      [createId("aud"), siteId, verId, committer.id, now],
    );
    await rbacQuery(
      `INSERT INTO audit_log (id, site_id, version_id, action, editor_kind, actor_user_id, created_at)
       VALUES ($1, $2, $3, 'edit', 'web', $4, $5)`,
      [createId("aud"), siteId, verId, author.id, now],
    );

    const spaceId = createId("sp");
    const threadId = createId("thr");
    await rbacQuery(
      `INSERT INTO comment_spaces (id, site_id, version_id, kind, created_at) VALUES ($1, $2, $3, 'main', $4)`,
      [spaceId, siteId, verId, now],
    );
    await rbacQuery(
      `INSERT INTO comment_threads (id, space_id, created_by, anchor, context_snapshot, status, created_at, updated_at)
       VALUES ($1, $2, $3, '{}', '{}', 'open', $4, $5)`,
      [threadId, spaceId, commenter.id, now, now],
    );
    await rbacQuery(
      `INSERT INTO comment_messages (id, thread_id, author_user_id, is_root, body, client_request_id, request_fingerprint, created_at)
       VALUES ($1, $2, $3, 1, 'Looks great!', $4, 'fp', $5)`,
      [createId("msg"), threadId, commenter.id, createId("req"), now],
    );

    const bySite = await loadSiteParticipants([siteId]);
    const list = bySite[siteId] ?? [];
    expect(list.map((p) => [p.name, p.role])).toEqual([
      ["Alex", "author"],
      ["Dana", "committer"],
      ["Leo", "commenter"],
    ]);
    expect(list[0]?.avatarUrl).toBe("https://example.com/alex.png");
  });

  it("reads unified feed, pinned scope, kind filters, and participant stacks in readDirectory", async () => {
    const author = await upsertUser({
      authProvider: "test",
      providerSubject: createId("feed-user"),
      email: "alex@work.example",
      displayName: "Alex",
    });
    const session = fakeSession(author.id);
    const req = new Request("https://example.test/");

    const htmlId = createId("s");
    const docId = createId("s");
    await insertSiteWithVersion(
      { id: htmlId, slug: htmlId, title: "Landing", kind: "single", editToken: "tok1", ownerId: author.id, visibility: "private" },
      { id: createId("v"), siteId: htmlId, entry: "index.html", source: "upload", fileCount: 1, byteSize: 100 },
    );
    await insertSiteWithVersion(
      { id: docId, slug: docId, title: "Spec PDF", kind: "document", editToken: "tok2", ownerId: author.id, visibility: "private" },
      { id: createId("v"), siteId: docId, entry: "spec.pdf", source: "upload", fileCount: 1, byteSize: 500 },
    );
    await pinSiteForUser(req, session, docId);

    const feed = await readDirectory(
      { userId: author.id },
      parseDirectoryQuery(new URLSearchParams(), "feed"),
    );
    expect(feed.sites.map((s) => s.slug)).toEqual(expect.arrayContaining([htmlId, docId]));
    expect(feed.pinnedSlugs).toContain(docId);
    expect(feed.scopeCounts?.pinned).toBe(1);
    expect(feed.kindCounts?.single).toBeGreaterThanOrEqual(1);
    expect(feed.kindCounts?.document).toBeGreaterThanOrEqual(1);

    const docEntry = feed.sites.find((s) => s.slug === docId);
    expect(docEntry?.pinned).toBe(true);
    expect(docEntry?.participants?.[0]?.name).toBe("Alex");

    const pinnedOnly = await readDirectory(
      { userId: author.id },
      parseDirectoryQuery(new URLSearchParams(), "pinned"),
    );
    expect(pinnedOnly.sites.map((s) => s.slug)).toEqual([docId]);

    const docsOnly = await readDirectory(
      { userId: author.id },
      parseDirectoryQuery(new URLSearchParams("kind=document"), "feed"),
    );
    expect(docsOnly.sites.every((s) => s.kind === "document")).toBe(true);
  });
});
