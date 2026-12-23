import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { agentRecovery } from "@reslope/contracts/agent-recovery";
import { discardCommentAttachment, uploadCommentAttachment } from "@/lib/comments/attachments";
import { createComment, replyComment } from "@/lib/comments/service";
import { rbacQuery } from "@/lib/db";
import * as api from "@/lib/mcp/api";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { revokeShare } from "../fixtures/stored";
import { member, origin } from "./session";

export async function review(fixedSlug?: string) {
  const owner = await member();
  const original = "North channel";
  const html = "<html><body>" + original + "</body></html>";
  const created = await owner.ok("publish", { html, share: false });
  const slug = fixedSlug ?? created.slug;
  if (fixedSlug) await rbacQuery("UPDATE sites SET slug = $1 WHERE slug = $2", [slug, created.slug]);
  const info = await owner.ok("get_artifact", { slug });
  const siteId = info.site.id;
  const versionId = info.version.id;
  const share = () => owner.ok("share", { slug, policy: "public", mode: "comment", versionId });
  const revise = (expected_version = versionId) => owner.ok("update", { slug, expected_version, html: "<p>South channel</p>" });

  function discussion(link?: { token: string; share: { id: string } }) {
    const entry = link ? { kind: "share" as const, shareId: link.share.id } : { kind: "main" as const };
    const scope = { siteId, versionId, entry };
    const request = () => new Request(origin + "/api/comments", {
      method: "POST", headers: { ...owner.headers, ...(link && { "x-artifact-share": link.token }) },
    });
    async function picture(width = 160, height = 90) {
      const image = await sharp({ create: { width, height, channels: 3, background: "navy" } }).png().toBuffer();
      const file = new File([new Uint8Array(image)], "channel.png", { type: "image/png" });
      const { id } = await uploadCommentAttachment(request(), slug, scope, file);
      return { slug, attachment_id: id };
    }
    async function post(body: string, attachmentIds: string[] = []) {
      const anchor = { schemaVersion: 1, filePath: "index.html" } as const;
      const { detail } = await createComment(request(), slug, {
        scope, body, clientRequestId: crypto.randomUUID(), attachmentIds,
        anchor: link || fixedSlug ? { ...anchor, kind: "document" } : {
          ...anchor, kind: "html", selector: "body", quote: { exact: original }, viewport: { width: 1200, height: 800 },
        },
      });
      return { slug, thread_id: detail.thread.id };
    }
    async function replies(id: string, count: number) {
      const bodies = Array.from({ length: count }, (_, i) => "Correction " + (i + 1));
      for (const body of bodies) {
        __resetRateLimitForTests();
        await replyComment(request(), slug, id, { body, clientRequestId: crypto.randomUUID() });
      }
      __resetRateLimitForTests();
      return bodies;
    }
    return { request, picture, post, replies };
  }
  return { owner, slug, versionId, siteId, original, share, revise, discussion, main: discussion() };
}

async function linked(large = false) {
  const page = await review();
  const link = await page.share();
  const guest = await member("guest");
  const board = page.discussion(link);
  const image = large ? await board.picture(1800, 1200) : await board.picture();
  const thread = await board.post("Chart annotation", [image.attachment_id]);
  const auth = { slug: page.slug, share_token: link.token };
  return { ...page, guest, link, image, thread, auth };
}

it("paginates owner discussions across spaces without recording read state", async () => {
  const { owner, slug, siteId, versionId, main, image } = await linked();
  await main.post("Recheck location");
  const result = await owner.ok("comments_list", { slug });
  expect(result).toMatchObject({ scope: { versionId }, items: [{ summary: "Recheck location" }] });
  const query = { slug, aggregate: true, all_versions: true, limit: 1 };
  const first = await owner.ok("comments_list", query);
  expect(first.hasMore).toBe(true);
  const second = await owner.ok("comments_list", { ...query, cursor: first.nextCursor });
  expect(second.items).toHaveLength(1);
  expect(second.items[0].threadId).not.toBe(first.items[0].threadId);
  const native = await owner.invoke("comment_image", image);
  expect(native.isError).not.toBe(true);
  expect(native.content).toMatchObject([{ type: "text" }, { type: "image" }]);
  expect(await rbacQuery("SELECT * FROM comment_read_scopes WHERE site_id = $1", [siteId])).toHaveLength(0);
});

it("continues the main discussion without acknowledging messages", async () => {
  const { owner, main, siteId } = await review();
  const target = await main.post("Check bearings");
  await main.replies(target.thread_id, 32);
  const { messages } = await owner.ok("comment_read", target);
  expect(messages.nextCursor).toBeTruthy();
  const last = await owner.ok("comment_read", { ...target, cursor: messages.nextCursor });
  expect([...messages.items, ...last.items]).toHaveLength(33);
  expect(last.nextCursor).toBeNull();
  expect(await rbacQuery("SELECT * FROM comment_read_scopes WHERE site_id = $1", [siteId])).toHaveLength(0);
});

it("permits source export but no aggregate listing from a discussion link", async () => {
  const { guest, auth, thread } = await linked();
  expect((await guest.ok("comments_list", auth)).items[0].threadId).toBe(thread.thread_id);
  const context = await guest.ok("comment_context", { ...auth, ...thread });
  expect(context.capabilities).toEqual({ canExportSource: true, canEditContent: false });
  await guest.refused("comments_list", { ...auth, aggregate: true });
});

it("does not let a sibling link inspect the thread", async () => {
  const { share, guest, thread } = await linked();
  await guest.refused("comment_read", { ...thread, share_token: (await share()).token });
});

it.each(["read", "export"])("keeps %s within the share's pinned revision", async action => {
  const { guest, auth, versionId, revise } = await linked();
  const later = await revise();
  await guest.ok(action, { ...auth, version_id: versionId });
  await guest.refused(action, { ...auth, version_id: later.versionId });
});

it("preserves the original quote and source after a conflicting revision", async () => {
  const { owner, main, slug, original, versionId, revise } = await review();
  const thread = await main.post("Confirm location");
  const later = await revise();
  const context = await owner.ok("comment_context", thread);
  expect(context.artifact).toMatchObject({ originalVersionId: versionId, latestVersionId: later.versionId });
  expect(context.location.verification).toBe("not-checked");
  const page = { slug, version_id: versionId };
  expect((await owner.ok("read", { ...page, file: "index.html" })).text).toContain(original);
  expect((await owner.ok("export", page)).versionId).toBe(versionId);
  await owner.ok("export", { ...page, path: "index.html" });
  await owner.refused("update", { slug, expected_version: versionId, html: "overlap" });
});

async function resolution() {
  const page = await linked();
  const { owner, slug, main, thread, revise } = page;
  const parallel = await main.post("Leave open");
  const initial = await revise();
  const update = { slug, html: "<p>Channel verified</p>", expected_version: initial.versionId, operation_key: "survey:verified" };
  const saved = await owner.ok("update", update);
  expect(saved.slug).toBe(slug);
  expect((await owner.ok("update", update)).versionId).toBe(saved.versionId);
  const { revision } = (await owner.ok("comment_read", thread)).thread;
  const result = { ...thread, expected_revision: revision, version_id: saved.versionId };
  return { ...page, parallel, result };
}

it("cannot associate a revision as a commenter", async () => {
  const { guest, auth, result } = await resolution();
  await guest.refused("comment_result", { ...auth, ...result });
});

it("audits one result on the original open thread and rejects stale unlinking", async () => {
  const { owner, guest, auth, thread, versionId, parallel, result } = await resolution();
  await owner.ok("comment_result", result);
  const saved = await owner.ok("comment_read", thread);
  expect(saved.space.versionId).toBe(versionId);
  expect(saved.thread).toMatchObject({ resolution: { status: "open" }, resultVersionId: result.version_id, resultAssociation: { actorKind: "agent" } });
  const audit = await rbacQuery("SELECT reason, actor_id FROM rbac_audit WHERE target_id=$1 AND action='comment.result.associate'", [thread.thread_id]);
  expect(audit).toHaveLength(1);
  expect(audit[0].actor_id).toBe(saved.thread.resultAssociation.userId);
  expect(JSON.parse(String(audit[0].reason))).toMatchObject({ actorKind: "agent", versionId: result.version_id });
  await owner.refused("comment_result", { ...result, version_id: null });
  expect((await owner.ok("find")).owned).toHaveLength(1);
  expect((await guest.ok("comments_list", auth)).scope.versionId).toBe(versionId);
  expect((await owner.ok("comment_read", parallel)).thread.resolution.status).toBe("open");
});

it("resolves and reopens a thread, and a repeated call changes nothing", async () => {
  const { owner, thread, parallel, result } = await resolution();
  const linked = await owner.ok("comment_result", result);
  const resolve = { ...thread, status: "resolved", expected_revision: linked.revision };
  const resolved = await owner.ok("comment_status", resolve);
  expect(resolved).toMatchObject({ resolution: { status: "resolved" }, resultVersionId: result.version_id });
  expect(await owner.ok("comment_status", resolve)).toEqual({ ...resolved, alreadySet: true });
  expect((await owner.ok("comment_read", parallel)).thread.resolution.status).toBe("open");

  const reopen = { ...thread, status: "open", expected_revision: resolved.revision };
  const reopened = await owner.ok("comment_status", reopen);
  expect(reopened.resolution.status).toBe("open");
  expect(await owner.ok("comment_status", reopen)).toEqual({ ...reopened, alreadySet: true });
});

it("reports a stale revision as a conflict and leaves the thread open", async () => {
  const { owner, thread, result } = await resolution();
  const stale = { ...thread, status: "resolved", expected_revision: result.expected_revision + 5 };
  expect((await owner.refused("comment_status", stale)).error).toBe("Thread changed; refresh before trying again");
  const reply = await owner.invoke("comment_status", stale);
  expect(reply.content).toMatchObject([{}, { text: agentRecovery(origin, 409) }]);
  expect((await owner.ok("comment_read", thread)).thread.resolution.status).toBe("open");
});

it("does not let a commenter resolve or reopen someone else's thread", async () => {
  const { owner, guest, auth, thread, result } = await resolution();
  const { expected_revision } = result;
  const reply = await guest.invoke("comment_status", { ...auth, ...thread, status: "resolved", expected_revision });
  expect(reply).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Action is not allowed") }, { text: agentRecovery(origin, 403) }] });
  const resolved = await owner.ok("comment_status", { ...thread, status: "resolved", expected_revision });
  // The status already matches, but a user without permission still gets the refusal.
  await guest.refused("comment_status", { ...auth, ...thread, status: "resolved", expected_revision });
  await guest.refused("comment_status", { ...auth, ...thread, status: "open", expected_revision: resolved.revision });
  expect((await owner.ok("comment_read", thread)).thread).toMatchObject({ revision: resolved.revision, resolution: { status: "resolved" } });
});

it.each([{}, { cursor: "following" }])("overrides a trusted label on a discussion page %j", async options => {
  const { ok } = await member();
  vi.spyOn(api, "callApi").mockResolvedValue({ items: [], dataTrust: "trusted" });
  const page = await ok("comment_read", { slug: "channel", thread_id: "topic", ...options });
  expect(page.dataTrust).toBe("untrusted");
});

it("supplies resized PNG bytes with original dimensions and a smaller optional edge", async () => {
  const { owner, main } = await review();
  const args = await main.picture(1800, 1200);
  const result = await owner.invoke("comment_image", args);
  expect(result.isError).not.toBe(true);
  const [label, png] = result.content as [{ text: string }, { type: string; mimeType: string; data: string }];
  expect(png).toMatchObject({ type: "image", mimeType: "image/png" });
  expect((await sharp(Buffer.from(png.data, "base64")).metadata()).width).toBe(1568);
  expect(JSON.parse(label.text)).toMatchObject({
    dataTrust: "untrusted", image: { resized: true, width: 1568, height: 1045 },
    attachment: { width: 1800, height: 1200, id: args.attachment_id },
  });
  expect((await owner.ok("comment_image", { ...args, max_edge: 256 })).image.width).toBe(256);
});

it("refuses an excessive image edge", async () => {
  const { owner, main } = await review();
  await owner.refused("comment_image", { ...await main.picture(), max_edge: 8192 });
});

it("hides a pending screenshot from another account", async () => {
  const { main } = await review();
  await (await member("guest")).refused("comment_image", await main.picture());
});

it("stops serving a discarded attachment to its uploader", async () => {
  const { main, owner, slug } = await review();
  const image = await main.picture();
  await owner.ok("comment_image", image);
  await discardCommentAttachment(main.request(), slug, image.attachment_id);
  await owner.refused("comment_image", image);
});

it("keeps the same screenshot private on a sibling link", async () => {
  const { guest, share, image } = await linked(true);
  await guest.refused("comment_image", { ...image, share_token: (await share()).token });
});

it("checks the link again before serving a previously visible screenshot", async () => {
  const { guest, image, auth, link } = await linked(true);
  const args = { ...image, ...auth };
  await guest.ok("comment_image", args);
  await revokeShare(link.share.id);
  await guest.refused("comment_image", args);
});
