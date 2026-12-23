import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { aggregate, context, options, threads } from "@/lib/application/discussions/routes";
import { getAgentContext } from "@/lib/comments/agent-context";
import { createComment, mutateMessage, replyComment } from "@/lib/comments/service";
import { rbacQuery as sql } from "@/lib/db";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { getPublisher } from "@/lib/storage";
import { createSite, editSite } from "@/lib/sites";
import { buildCommentPdf } from "./fixtures/comment-pdf";
import { review, reviewer } from "./fixtures/discussion-events";
import { revokeShare } from "./fixtures/stored";
import { committed, folderFiles, testAudit } from "./helpers";

describe("Choosing a review", () => {
  it.each([true, false])("shows the editor only public link metadata and readable versions, pinned %s", async pinned => {
    const { editor, invite, versionId, target } = await review();
    const { token } = await invite(pinned);
    const response = await options.GET(editor.request(), target);
    expect(response.status).toBe(200);
    const choices = await response.json();
    expect(choices).toMatchObject({ shares: [{ label: "Customer review", versionIds: [versionId] }], versions: [{ id: versionId }] });
    expect(JSON.stringify(choices)).not.toContain(token);
    expect(JSON.stringify(choices)).not.toContain("tokenHash");
  });
  it.each([["reader", 404], ["unexpected query", 400]] as const)("rejects destination lookup by %s", async (reason, status) => {
    const { editor, guest, target, invite } = await review();
    await invite(false);
    const request = reason === "reader" ? guest.request() : editor.request({ query: "utm_source=x" });
    expect((await options.GET(request, target)).status).toBe(status);
  });
  it.each([["reader", "", 404], ["duplicate", "sort=newest&sort=oldest", 400], ["unknown", "unknown=1", 400]] as const)(
    "rejects aggregate lookup for %s", async (reason, query, status) => {
      const { editor, guest, target, start } = await review();
      await start();
      expect((await aggregate.GET((reason === "reader" ? guest : editor).request({ query }), target)).status).toBe(status);
    });

  it("lists every author if the editor does not choose one", async () => {
    const { editor, guest, main, start, target } = await review();
    const ids = [await start(), await start(main, guest)];
    const page = await (await aggregate.GET(editor.request(), target)).json();
    expect(page.total).toBe(2);
    expect(page.items.map(({ thread }: { thread: { id: string } }) => thread.id).sort()).toEqual(ids.sort());
  });

  async function firstPage() {
    const { editor, guest, start, target } = await review();
    const a = await start(), b = await start();
    await sql("UPDATE comment_threads SET created_at=1 WHERE id=$1", [a]);
    await sql("UPDATE comment_threads SET created_at=2 WHERE id=$1", [b]);
    const filter = { sort: "oldest", limit: "1", authorUserId: editor.id };
    const list = (change = {}) => aggregate.GET(editor.request({ query: new URLSearchParams({ ...filter, ...change }).toString() }), target);
    const first = await (await list()).json();
    expect(first).toMatchObject({ total: 2, nextCursor: expect.any(String), items: [{ thread: { id: a } }] });
    return { guest, editor, target, list, b, cursor: first.nextCursor };
  }
  it("counts matching threads once, then continues oldest first", async () => {
    const { list, b, cursor, guest, editor, target } = await firstPage();
    const last = await (await list({ cursor })).json();
    expect(last).toMatchObject({ items: [{ thread: { id: b } }], nextCursor: null });
    expect(last).not.toHaveProperty("total");
    const query = new URLSearchParams({ sort: "newest", cursor }).toString();
    expect((await aggregate.GET(editor.request({ query }), target)).status).toBe(400);
    expect((await aggregate.GET(guest.request(), target)).status).toBe(404);
  });
  it.each(["author", "sort"])("rejects a cursor after changing the %s alone", async key => {
    const { list, guest, cursor } = await firstPage();
    const filter = key === "author" ? { authorUserId: guest.id } : { sort: "newest" };
    expect((await list({ cursor, ...filter })).status).toBe(400);
  });
});

describe("What stays with the original file", () => {
  it("prevents cross-site submission before opening the file", async () => {
    const { editor, target, note } = await review();
    await flushAfterResponseForTests();
    const probe = vi.spyOn(getPublisher(), "sizeOf");
    const request = editor.request({ body: note() });
    request.headers.set("origin", "https://unrelated.example");
    expect((await threads.POST(request, target)).status).toBe(401);
    expect(probe).not.toHaveBeenCalled();
  });

  it.each(["editor", "guest"])("erases only the deleted evidence and keeps the %s reply", async writer => {
    const { editor, guest, slug, target, versionId, note } = await review();
    const created = await threads.POST(editor.request({ body: note() }), target);
    expect(created.status).toBe(201);
    const { thread, messages } = await created.json();
    expect(thread.context.excerpt).toBe("City lights");
    const read = () => getAgentContext(editor.request(), slug, thread.id);
    const original = await read();
    expect(original.capabilities).toEqual({ canExportSource: true, canEditContent: true });
    expect(original.artifact.originalVersionId).toBe(versionId);
    expect(original.evidence.captureStatus).toBe("unsupported");
    expect(JSON.stringify(original)).not.toMatch(/hidden-credit|storageKey|editToken|claimToken|requestFingerprint/);
    const reply = await replyComment((writer === "editor" ? editor : guest).request(), slug, thread.id, { body: "Brighter", clientRequestId: randomUUID() });
    await mutateMessage(editor.request(), slug, thread.id, messages.items[0].id, { expectedRevision: 1 }, "delete");
    const after = await read();
    expect(JSON.stringify(after)).not.toContain("City lights");
    expect(after.threads[0].messages.items.find(item => item.id === reply.id)?.content).toEqual({ state: "visible", body: "Brighter" });
  });

  it("drops split surrogate halves from excerpts and quote prefixes", async () => {
    const lead = "a".repeat(1999);
    const { editor, slug, note } = await review(false, `<p>${lead}😀 end</p>`);
    const page = await createComment(editor.request(), slug, { ...note(), anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } });
    expect(page.detail.thread.context.excerpt).toBe(lead);
    const input = note();
    if (input.anchor.kind !== "html") throw Error("Expected HTML");
    input.anchor.selector = "p";
    input.anchor.viewport = { width: 9, height: 9 };
    input.anchor.quote = { exact: "end", prefix: "😀".slice(1) + " " };
    const selected = await createComment(editor.request(), slug, input);
    expect(selected.detail.thread.anchor).toMatchObject({ quote: { exact: "end", prefix: " " } });
  });

  it("refuses a point on an empty raster", async () => {
    const editor = await reviewer();
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "<p>Grid</p>", "tile.png": "" }) }, { ownerId: editor.id });
    await expect(createComment(editor.request(), site.slug, {
      body: "Tile", clientRequestId: randomUUID(), scope: { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" } },
      anchor: { kind: "image", filePath: "tile.png", schemaVersion: 1, region: { kind: "point", point: { x: 0.5, y: 0.5 } } },
    })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("a later publication does not move the quote", async () => {
    const { start, note, slug, versionId, site, editor } = await review();
    const thread = await start();
    const next = committed(await editSite(slug, { content: "<h2>Daylight</h2>" }, testAudit()));
    await sql("UPDATE sites SET official_version_id=$1 WHERE id=$2", [versionId, site.id]);
    const detail = await getAgentContext(editor.request(), slug, thread);
    expect(detail.scope.versionId).toBe(versionId);
    expect(detail.artifact).toMatchObject({ latestVersionId: next.version.id, originalVersionId: versionId });
    expect(detail.threads[0].thread.anchor).toEqual(note().anchor);
  });

  it.each([false, true])("drops guest access on revocation and preserves owner inspection, pinned %s", async pinned => {
    const { guest, editor, invite, slug, start } = await review();
    const { id, token, scope } = await invite(pinned);
    const threadId = await start(scope, guest, token);
    const page = await getAgentContext(guest.request({ token }), slug, threadId);
    expect(page.capabilities).toEqual({ canEditContent: false, canExportSource: true });
    expect(JSON.stringify(page)).not.toContain(token);
    const route = { params: Promise.resolve({ slug, threadId }) };
    expect((await context.GET(guest.request(), route)).status).toBe(200);
    await revokeShare(id);
    expect((await context.GET(guest.request({ token }), route)).status).toBe(404);
    expect((await getAgentContext(editor.request(), slug, threadId)).scope.entry).toEqual(scope.entry);
  });
});

describe("PDF evidence", () => {
  async function book(page: number) {
    const { site, versionId, editor, target, note } = await review();
    await getPublisher().writeFileToVersion(site.id, versionId, "map.pdf", buildCommentPdf(1));
    const payload = { ...note(), anchor: { kind: "pdf", schemaVersion: 1, page, filePath: "map.pdf",
      region: { kind: "point", point: { x: 0.5, y: 0.5 } } } } as const;
    return { editor, payload, target, slug: site.slug };
  }
  it("rejects a second page in a single-page map", async () => {
    const { payload, editor, target } = await book(2);
    expect((await threads.POST(editor.request({ body: payload }), target)).status).toBe(400);
  });
  it("checks a changed request even after replaying the original PDF comment", async () => {
    const { payload, editor, slug } = await book(1);
    const { detail } = await createComment(editor.request(), slug, payload);
    const probe = vi.spyOn(getPublisher(), "sizeOf").mockRejectedValue(Error("File unavailable"));
    const retry = (body: string) => createComment(editor.request(), slug, { ...payload, body });
    await expect(retry(payload.body)).resolves.toMatchObject({ replayed: true, detail: { thread: { id: detail.thread.id } } });
    await expect(retry("Other location")).rejects.toMatchObject({ statusCode: 409 });
    expect(probe).not.toHaveBeenCalled();
  });
});
