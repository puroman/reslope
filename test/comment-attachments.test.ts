import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { attachment, attachments } from "@/lib/application/discussions/routes";
import { errorResponse } from "@/lib/api-http";
import { rbacQuery as sql } from "@/lib/db";
import { checkRateLimit } from "@/lib/ratelimit";
import { getAttachments, getStorage } from "@/lib/storage";
import { fingerprint } from "@/lib/comments/store";
import { getAgentContext } from "@/lib/comments/agent-context";
import { listAgentComments } from "@/lib/comments/agent-list";
import { COMMENT_ATTACHMENT_TTL_MS, discardCommentAttachment, normalizeCommentImage, readCommentAttachment,
  sweepCommentAttachments, uploadCommentAttachment } from "@/lib/comments/attachments";
import { associateCommentResult, createComment, getCommentDetail, listComments, mutateMessage, replyComment, setCommentReaction } from "@/lib/comments/service";
import { commentAttachmentSchema, createCommentSchema, editCommentSchema, replyCommentSchema } from "@reslope/contracts/discussions/contracts";
import { board, draft, origin, prose, visit, type Visitor } from "./fixtures/discussion";
import { revokeShare } from "./fixtures/stored";

const max = 5 * 1024 * 1024;
const png = (width = 3, height = 2) => sharp({ create: { width, height, channels: 3, background: "red" } }).png().toBuffer();
const file = (bytes: Buffer, name = "test.png", type?: string) => new File([new Uint8Array(bytes)], name, { type });
const noise = (width: number, height: number) =>
  sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });

async function expireDraft(id: string) {
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now);
  await sql("UPDATE comment_attachments SET created_at=$1 WHERE id=$2", [now - COMMENT_ATTACHMENT_TTL_MS - 1, id]);
}

async function gallery() {
  const b = await board(), sample = file(await png(), "test.png", "image/png");
  const put = (owner: Visitor = b.author, scope = b.main) => uploadCommentAttachment(visit(owner), b.slug, scope, sample);
  const fetch = (id: string, visitor: Visitor = b.author) => readCommentAttachment(visit(visitor), b.slug, id);
  const download = (id: string) => attachment.GET(visit(b.author), { params: Promise.resolve({ slug: b.slug, id }) });
  const publishImage = (id: string, actor: Visitor = b.author, scope = b.main) =>
    createComment(visit(actor), b.slug, { ...draft(scope, ""), attachmentIds: [id] });
  const rows = () => sql("SELECT id, deleted_at FROM comment_attachments WHERE site_id=$1", [b.site.id]);
  async function reserve(count: number, age = 0) {
    for (let n = 0; n < count; n++) await sql(`INSERT INTO comment_attachments
      (id,owner_id,created_at,site_id,version_id,name,mime_type,width,height,byte_size)
      VALUES($1,$2,$3,$4,$5,'sample.png','image/png',7,5,90)`,
    ["cat_" + randomUUID(), b.author.id, Date.now() - age, b.site.id, b.versionId]);
  }
  return { ...b, sample, put, fetch, download, publishImage, rows, reserve };
}

describe("Raster input and download headers", () => {
  it("serves newly encoded PNG bytes only to a private, uncached response", async () => {
    const { author, params, main, download, sample } = await gallery();
    const data = new FormData();
    data.append("file", sample, "../maps\\bay.png");
    data.append("scope", JSON.stringify(main));
    const response = await attachments.POST(new Request(origin, { method: "POST", body: data, headers: { origin, cookie: author.cookie } }), params);
    expect(response.status).toBe(201);
    const image = commentAttachmentSchema.parse(await response.json());
    expect(image).toMatchObject({ width: 3, height: 2, mimeType: "image/png" });
    expect(image.name).not.toMatch(/[/\\]/);
    const result = await download(image.id);
    expect(result.status).toBe(200);
    expect(Object.fromEntries(result.headers)).toMatchObject({
      "cache-control": "private, no-store", "content-type": "image/png", "x-content-type-options": "nosniff",
    });
    expect((await result.arrayBuffer()).byteLength).toBe(image.byteSize);
  });

  it.each([["anonymous", 401], ["bad boundary", 400], ["declared size", 413], ["invalid scope", 400]] as const)(
    "refuses multipart input with %s", async (fault, status) => {
      const { author, params, sample, rows } = await gallery();
      const headers = new Headers({ origin });
      if (fault !== "anonymous") headers.set("cookie", author.cookie);
      if (fault === "bad boundary") headers.set("content-type", "multipart/form-data; boundary=broken");
      if (fault === "declared size") headers.set("content-type", "multipart/form-data; boundary=x");
      if (fault === "declared size") headers.set("content-length", String(6 * 1024 * 1024));
      const form = new FormData();
      form.set("scope", "{");
      form.set("file", sample);
      const body = fault === "invalid scope" ? form : fault === "declared size" ? "x" : "malformed";
      expect((await attachments.POST(new Request(origin, { method: "POST", headers, body }), params)).status).toBe(status);
      expect(await rows()).toEqual([]);
    });

  it.each([
    ["vector", () => Buffer.from('<svg width="8" height="8" xmlns="http://www.w3.org/2000/svg"/>')],
    ["unrecognised data", () => Buffer.from("not an image")],
    ["truncated photo", async () => (await noise(32, 32).jpeg().toBuffer()).subarray(0, 85)],
    ["height over 8192", () => png(1, 8193)], ["width over 8192", () => png(8193, 1)],
    ["over 16 million pixels within the edge limit", () => png(4001, 4000)],
  ] as const)("rejects %s even with a raster extension", async (_, input) => {
    const bytes = await input();
    const result = normalizeCommentImage(bytes, "shore.png");
    await expect(result).rejects.toMatchObject({ code: "image_invalid", statusCode: 400 });
    expect(await result.catch(error => errorResponse(error).json())).toMatchObject({ code: "image_invalid" });
  });

  it("strips the parent path from a three-by-two PNG", async () => {
    const image = await normalizeCommentImage(await png(), "../test.png");
    expect(image).toMatchObject({ width: 3, height: 2 });
    expect(image.name).not.toContain("/");
  });

  it("rejects a truncated JPEG before saving it", async () => {
    const photo = await noise(2000, 2000).jpeg({ quality: 65 }).withMetadata({ orientation: 6 }).toBuffer();
    await expect(normalizeCommentImage(photo.subarray(0, 100), "truncated.jpg"))
      .rejects.toMatchObject({ statusCode: 400, code: "image_invalid" });
  });

  it("rejects excessive source bytes before decoding", async () => {
    await expect(normalizeCommentImage(Buffer.alloc(max + 1), "map.jpg")).rejects.toMatchObject({ statusCode: 413, code: "image_too_large" });
  });

  it.each([
    { name: "photo", type: "image/jpeg", width: 2000, height: 2000, quality: 65 },
    { name: "cliff", type: undefined, width: 1800, height: 1700, quality: 70 },
  ])("rotates the $name JPEG and removes EXIF while retaining JPEG storage", async ({ name, type, width, height, quality }) => {
    const photo = await noise(width, height).jpeg({ quality }).withMetadata({ orientation: 6 }).toBuffer();
    expect(photo.length).toBeLessThan(max);
    expect((await sharp(photo).png().toBuffer()).length).toBeGreaterThan(max);
    const { author, main, slug, download } = await gallery();
    const write = vi.spyOn(getAttachments(), "writeCommentAttachment");
    const image = await uploadCommentAttachment(visit(author), slug, main, file(photo, `${name}.jpeg`, type));
    expect(image).toMatchObject({ name: `${name}.jpg`, width: height, height: width, mimeType: "image/jpeg" });
    expect(image.byteSize).toBeLessThan(max);
    expect(write).toHaveBeenCalledWith(image.id, expect.any(Uint8Array), "image/jpeg");
    const response = await download(image.id);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).exif).toBeUndefined();
  });

  it("reduces a WebP whose PNG representation would not fit", async () => {
    const source = await noise(1800, 1800).webp({ quality: 70 }).toBuffer();
    expect(source.length).toBeLessThan(max);
    const result = await normalizeCommentImage(source, "../coast.webp");
    expect(result.name).not.toContain("/");
    expect(result).toMatchObject({ resized: true, mimeType: "image/png", height: result.width });
    expect(result.width).toBeLessThan(1800);
    expect(result.bytes.length).toBeLessThanOrEqual(max);
  });

  it.each([{}, { width: 0 }, { height: 0 }, { id: "../image" }, { mimeType: "image/svg+xml" }, { mimeType: "text/html" }, { token: "secret" }])(
    "blocks incomplete or unsafe draft metadata %j", patch => {
      const record = { id: "cat_image", width: 3, height: 2, name: "image.png", mimeType: "image/png", byteSize: 128 };
      expect(commentAttachmentSchema.parse(record)).toEqual(record);
      expect(commentAttachmentSchema.safeParse(Object.keys(patch).length ? { ...record, ...patch } : patch).success).toBe(false);
    });
});

describe("Draft ownership", () => {
  it("another reader cannot fetch a pending photo", async () => {
    const { put, reader, fetch } = await gallery();
    const image = await put();
    await expect(fetch(image.id, reader)).rejects.toMatchObject({ statusCode: 404 });
    expect((await fetch(image.id)).bytes.length).toBe(image.byteSize);
  });

  it("lets the owner claim a draft after two ineligible attempts", async () => {
    const { reader, author, link, main, put, slug } = await gallery();
    const image = await put(), input = { ...draft(main, ""), attachmentIds: [image.id] };
    const save = (actor: Visitor, scope = main) => createComment(visit(actor), slug, { ...input, scope });
    async function refused(attempt: ReturnType<typeof save>) {
      await expect(attempt).rejects.toMatchObject({ statusCode: 409 });
      expect((await listComments(visit(author), slug, { kind: "aggregate", siteId: main.siteId })).items).toEqual([]);
      expect(await sql("SELECT message_id FROM comment_attachments WHERE id=$1", [image.id])).toEqual([{ message_id: null }]);
    }
    await refused(save(reader));
    await refused(save(author, (await link()).scope));
    const { detail } = await save(author);
    await expect(replyComment(visit(author), slug, detail.thread.id, { ...prose("repeat"), attachmentIds: [image.id] }))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(discardCommentAttachment(visit(author), slug, image.id)).rejects.toMatchObject({ statusCode: 404 });
    expect(await sql("SELECT id FROM comment_threads WHERE space_id=$1", [detail.space.id])).toEqual([{ id: detail.thread.id }]);
    expect((await getCommentDetail(visit(author), slug, detail.thread.id)).messages.items).toMatchObject([{ attachments: [image] }]);
  });

  it("saves neither a comment nor a claim when the photo has expired", async () => {
    const { put, publishImage, author, slug, main } = await gallery();
    const { id } = await put();
    await expireDraft(id);
    await expect(publishImage(id)).rejects.toMatchObject({ statusCode: 409 });
    expect(await sql("SELECT message_id FROM comment_attachments WHERE id=$1", [id])).toEqual([{ message_id: null }]);
    const { items } = await listComments(visit(author), slug, { kind: "aggregate", siteId: main.siteId });
    expect(items).toEqual([]);
  });

  it("allows only one of two messages to acquire the same draft", async () => {
    const { put, publishImage } = await gallery();
    const { id } = await put();
    const outcomes = await Promise.allSettled([publishImage(id), publishImage(id)]);
    expect(outcomes.filter(o => o.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find(o => o.status === "rejected")?.reason).toMatchObject({ statusCode: 409 });
  });

  it("shows images in the order the comment names them, not in the order they arrived", async () => {
    const { put, author, slug, main } = await gallery();
    const arrived = [await put(), await put(), await put()], [one, two, three] = arrived.map(({ id }) => id);
    const input = { ...draft(main, "See"), attachmentIds: [three, one, two] };
    const { detail } = await createComment(visit(author), slug, input), thread = detail.thread.id, message = detail.messages.items[0].id;
    const shown = async () => (await getCommentDetail(visit(author), slug, thread)).messages.items[0].attachments?.map(({ id }) => id);
    expect([detail.messages.items[0].attachments?.map(({ id }) => id), await shown()]).toEqual([[three, one, two], [three, one, two]]);
    await createComment(visit(author), slug, input);
    expect(await shown()).toEqual([three, one, two]);
    const four = (await put()).id;
    const edit = (change: object, expectedRevision: number) => mutateMessage(visit(author), slug, thread, message, { body: "See", expectedRevision, ...change }, "edit");
    await edit({ attachmentIds: [four, three, two] }, 1);
    expect(await shown()).toEqual([four, three, two]);
    await edit({ body: "Only other words" }, 2);
    expect(await shown()).toEqual([four, three, two]);
  });

  it("keeps the attachment on a stale removal", async () => {
    const { put, publishImage, slug, author } = await gallery();
    const image = await put(), { detail } = await publishImage(image.id);
    const thread = detail.thread.id, message = detail.messages.items[0].id;
    const edit = (attachmentIds: string[]) => mutateMessage(visit(author), slug, thread, message, { body: "New", expectedRevision: 1, attachmentIds }, "edit");
    await edit([image.id]);
    await expect(edit([])).rejects.toMatchObject({ statusCode: 409 });
    const result = await getCommentDetail(visit(author), slug, thread);
    expect(result.messages.items).toMatchObject([{ attachments: [image] }]);
  });
});

describe("Upload capacity and retirement", () => {
  it("enforces the last upload slot and then the read budget before storage", async () => {
    const { reserve, put, author, download } = await gallery();
    const { id } = await put();
    await reserve(38);
    const results = await Promise.allSettled([put(), put()]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find(r => r.status === "rejected")?.reason).toMatchObject({ statusCode: 429, code: "image_limit" });
    const active = await sql("SELECT id FROM comment_attachments WHERE owner_id=$1 AND deleted_at IS NULL", [author.id]);
    expect(active).toHaveLength(40);
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    for (let i = 0; i < 240; i++) checkRateLimit(visit(author), Date.now() + 10_000, "comment-image-read:user:" + author.id, 240, 120);
    const read = vi.spyOn(getAttachments(), "readCommentAttachment");
    expect((await download(id)).status).toBe(429);
    expect(read).not.toHaveBeenCalled();
  });

  it.each(["write error", "revoked during write"])("retires the reservation on %s", async fault => {
    const { put, reader, link, rows } = await gallery();
    const shared = await link(), storage = getAttachments();
    const save = storage.writeCommentAttachment.bind(storage);
    vi.spyOn(storage, "writeCommentAttachment").mockImplementationOnce(async (...args) => {
      if (fault === "write error") throw Error("Disk full");
      await save(...args);
      await revokeShare(shared.id);
    });
    const pending = put(shared.as(reader), shared.scope);
    if (fault === "write error") await expect(pending).rejects.toThrow("Disk full");
    else await expect(pending).rejects.toMatchObject({ statusCode: 403 });
    expect(await rows()).toMatchObject([{ deleted_at: expect.any(Number) }]);
    await sweepCommentAttachments();
    expect(await rows()).toEqual([]);
  });

  it("discard records one deletion without sweeping unrelated abandoned files", async () => {
    const { put, reserve, author, slug, rows } = await gallery();
    const old = await put();
    await sql("UPDATE comment_attachments SET deleted_at=$1 WHERE id=$2", [Date.now(), old.id]);
    await reserve(40, COMMENT_ATTACHMENT_TTL_MS + 1000);
    const remove = vi.spyOn(getAttachments(), "removeCommentAttachment").mockRejectedValue(Error("Busy"));
    const { id } = await put();
    await discardCommentAttachment(visit(author), slug, id);
    const stamp = async () => (await rows()).find(r => r.id === id)!.deleted_at;
    const deleted = await stamp();
    expect(deleted).not.toBeNull();
    await expect(discardCommentAttachment(visit(author), slug, id)).rejects.toMatchObject({ statusCode: 404 });
    expect(await stamp()).toBe(deleted);
    expect(remove).not.toHaveBeenCalled();
    expect((await sweepCommentAttachments()).errors).toBeGreaterThanOrEqual(41);
    remove.mockRestore();
    await sweepCommentAttachments();
  });

  it("retries an abandoned file without removing a live message's bytes", async () => {
    const { put, rows, publishImage, fetch } = await gallery();
    const live = await put(), abandoned = await put();
    await publishImage(live.id);
    await expireDraft(abandoned.id);
    await expect(publishImage(abandoned.id)).rejects.toMatchObject({ statusCode: 409 });
    const storage = getAttachments(), remove = storage.removeCommentAttachment.bind(storage);
    const failure = vi.spyOn(storage, "removeCommentAttachment").mockImplementation(async id => {
      if (id === abandoned.id) throw Error("Retry");
      return remove(id);
    });
    expect((await sweepCommentAttachments()).errors).toBeGreaterThan(0);
    failure.mockRestore();
    await sweepCommentAttachments();
    expect(await rows()).toEqual([{ id: live.id, deleted_at: null }]);
    expect((await fetch(live.id)).attachment).toEqual(live);
  });

  it("a backlog larger than a batch cannot starve a removable image", async () => {
    const { reserve, rows } = await gallery();
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    await reserve(101, COMMENT_ATTACHMENT_TTL_MS + 1);
    const [{ id }] = await rows();
    const blocked = vi.spyOn(getAttachments(), "removeCommentAttachment").mockImplementation(async key => {
      if (key !== id) throw Error("Blocked");
    });
    for (let n = 0; n < 12; n++) await sweepCommentAttachments();
    const left = await rows();
    expect(left).toHaveLength(100);
    expect(left.map(row => row.id)).not.toContain(id);
    blocked.mockRestore();
    await sweepCommentAttachments();
  });
});

describe("Images on visible messages", () => {
  it("shows an image-only root to readers and agents without making the summary searchable", async () => {
    const { slug, main, put, fetch, reader, author } = await gallery();
    const image = await put();
    const payload = createCommentSchema.parse({ ...draft(main, ""), bodyFormat: "lightweight", attachmentIds: [image.id] });
    const save = () => createComment(visit(author), slug, payload);
    const { detail } = await save(), thread = detail.thread.id;
    expect(detail.messages.items[0]).toMatchObject({ content: { body: "", state: "visible", format: "lightweight" }, attachments: [image] });
    expect((await save()).replayed).toBe(true);
    expect((await fetch(image.id, reader)).bytes.length).toBe(image.byteSize);
    const find = (q?: string) => listComments(visit(author), slug, { kind: "space", scope: main, q });
    expect((await find()).items[0].messages.items[0].attachments).toEqual([image]);
    for (const word of ["attachment", "image"]) expect((await find(word)).items).toEqual([]);
    expect((await listAgentComments(visit(author), slug, { limit: 20 })).items).toMatchObject([
      { threadId: thread, summary: "Image attachment", attachmentCount: 1 },
    ]);
    expect((await getAgentContext(visit(author), slug, thread)).threads[0].messages.items[0].attachments).toEqual([image]);
  });

  it("removes download access along with the root message", async () => {
    const { slug, put, fetch, author, publishImage } = await gallery();
    const { id } = await put(), { detail } = await publishImage(id);
    await mutateMessage(visit(author), slug, detail.thread.id, detail.messages.items[0].id, { expectedRevision: 1 }, "delete");
    await expect(fetch(id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await getCommentDetail(visit(author), slug, detail.thread.id)).messages.items[0].attachments).toEqual([]);
  });

  it.each(["moderator", "writer"])("a %s tries to detach the reply photo", async role => {
    const { slug, author, reader, start, put, fetch } = await gallery();
    const { thread } = await start(), image = await put(reader);
    const response = await replyComment(visit(reader), slug, thread, {
      ...prose("`north`"), bodyFormat: "lightweight", attachmentIds: [image.id],
    });
    expect(response.attachments).toEqual([image]);
    const actor = role === "writer" ? reader : author;
    const edit = mutateMessage(visit(actor), slug, thread, response.id, { body: "south", expectedRevision: 1, attachmentIds: [] }, "edit");
    if (role === "moderator") return expect(edit).rejects.toMatchObject({ statusCode: 403 });
    expect((await edit).attachments).toEqual([]);
    await expect(fetch(image.id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("allows downloads only through the correct link while it remains live", async () => {
    const { author, reader, site, versionId, link, put, fetch, publishImage } = await gallery();
    const entrance = await link(), image = await put(author, entrance.scope);
    await publishImage(image.id, author, entrance.scope);
    await expect(fetch(image.id, reader)).rejects.toMatchObject({ statusCode: 404 });
    expect((await fetch(image.id, entrance.as(reader))).attachment).toEqual(image);
    expect(await getStorage().list(site.id, versionId)).not.toContain(image.id);
    await expect(fetch(image.id, (await link()).as(reader))).rejects.toMatchObject({ statusCode: 404 });
    await revokeShare(entrance.id);
    await expect(fetch(image.id, entrance.as(reader))).rejects.toMatchObject({ statusCode: 404 });
  });

  it("keeps evidence on the original private version when an editor links a newer answer", async () => {
    const { author, reader, site, slug, versionId, link, publish } = await board("private");
    const first = await link("comment", "public", versionId), second = await link("comment", "public", versionId);
    const writer = first.as(reader);
    const image = await uploadCommentAttachment(visit(writer), slug, first.scope, file(await png()));
    const { detail } = await createComment(visit(writer), slug, {
      ...draft(first.scope, "Find the `delta`"), bodyFormat: "lightweight", attachmentIds: [image.id],
    });
    const thread = detail.thread.id;
    await setCommentReaction(visit(author), slug, thread, detail.messages.items[0].id, "🌊", true);
    const matches = await listComments(visit(writer), slug, { kind: "space", scope: first.scope, q: "delta", participated: true });
    expect(matches.items).toMatchObject([{ thread: { id: thread }, messages: { items: [{
      content: { format: "lightweight" }, attachments: [image], reactions: [{ emoji: "🌊", count: 1, reacted: false }],
    }] } }]);
    expect((await listComments(visit(second.as(reader)), slug, { kind: "space", scope: second.scope, q: "delta" })).items).toEqual([]);
    await expect(readCommentAttachment(visit(second.as(reader)), slug, image.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await listComments(visit(author), slug, { kind: "aggregate", siteId: site.id, q: "delta" })).items).toHaveLength(1);
    const next = await publish();
    await associateCommentResult(visit(author), slug, thread, { expectedRevision: 1, versionId: next.versionId });
    const bundle = await getAgentContext(visit(author), slug, thread);
    expect(bundle.scope.versionId).toBe(versionId);
    expect(bundle.threads[0].thread).toMatchObject({ resultVersionId: next.versionId, resolution: { status: "open" } });
    expect(bundle.threads[0].messages.items[0].attachments).toEqual([image]);
    const pinned = await getCommentDetail(visit(writer), slug, thread);
    expect(pinned.thread.resultVersionId).toBeNull();
    expect(pinned.messages.items[0].attachments).toEqual([image]);
  });
});

describe("Editing and restoring earlier drafts", () => {
  it.each(["", "First draft"])("retains a photo through repeated blank edits of %j", async body => {
    const { put, slug, author, main } = await gallery();
    const image = await put();
    const { detail } = await createComment(visit(author), slug, { ...draft(main, body), attachmentIds: [image.id] });
    for (const expectedRevision of [1, 2]) {
      const edit = editCommentSchema.parse({ body: "", expectedRevision });
      const message = await mutateMessage(visit(author), slug, detail.thread.id, detail.messages.items[0].id, edit, "edit");
      expect(message.content).toEqual({ state: "visible", body: "" });
      expect(message.attachments).toEqual([image]);
    }
    const clear = { body: "", attachmentIds: [], expectedRevision: 3 };
    expect(editCommentSchema.safeParse(clear).success).toBe(false);
    await expect(mutateMessage(visit(author), slug, detail.thread.id, detail.messages.items[0].id, clear, "edit"))
      .rejects.toMatchObject({ statusCode: 400 });
    const saved = await getCommentDetail(visit(author), slug, detail.thread.id);
    expect(saved.messages.items[0]).toMatchObject({ revision: 3, attachments: [image] });
  });

  it("refuses to blank a text reply even when its root has a photo", async () => {
    const { author, put, publishImage, slug } = await gallery();
    const { detail } = await publishImage((await put()).id);
    const thread = detail.thread.id;
    const reply = await replyComment(visit(author), slug, thread, prose("Follow the river"));
    const edit = editCommentSchema.parse({ body: "", expectedRevision: 1 });
    await expect(mutateMessage(visit(author), slug, thread, reply.id, edit, "edit")).rejects.toMatchObject({ statusCode: 400 });
    const saved = await getCommentDetail(visit(author), slug, thread);
    expect(saved.messages.items.find(item => item.id === reply.id)).toMatchObject({
      revision: 1, content: { state: "visible", body: "Follow the river" },
    });
  });

  it.each(["last photo", "last word"])("rejects removing the %s without bumping revision", async loss => {
    const { put, main, author, slug } = await gallery();
    const ids = loss === "last photo" ? [(await put()).id] : undefined;
    const { detail } = await createComment(visit(author), slug, { ...draft(main), attachmentIds: ids });
    const edit = { expectedRevision: 1, body: "", attachmentIds: ids ? [] : undefined };
    expect(editCommentSchema.safeParse(edit).success).toBe(!ids);
    await expect(mutateMessage(visit(author), slug, detail.thread.id, detail.messages.items[0].id, edit, "edit"))
      .rejects.toMatchObject({ statusCode: 400 });
    const [message] = (await getCommentDetail(visit(author), slug, detail.thread.id)).messages.items;
    expect(message.revision).toBe(1);
    expect(message.attachments?.map(a => a.id)).toEqual(ids ?? []);
  });

  async function restored() {
    const { author, main, slug } = await board();
    const create = createCommentSchema.parse(draft(main));
    const { detail } = await createComment(visit(author), slug, create);
    const threadId = detail.thread.id;
    const install = async (id: string, payload: object) => sql("UPDATE comment_messages SET request_fingerprint=$1,rich_content=NULL WHERE id=$2",
      [await fingerprint(sql, payload), id]);
    await install(detail.messages.items[0].id, { type: "create", ...create });
    const retry = (changes: object = {}) => createComment(visit(author), slug,
      createCommentSchema.parse({ ...create, attachmentIds: [], bodyFormat: "plain", ...changes }));
    return { author, slug, threadId, install, retry };
  }

  it("replays legacy messages but refuses changed submissions with the same IDs", async () => {
    const { author, slug, threadId, install, retry: submit } = await restored();
    const changes = [{ body: "Different" }, { bodyFormat: "lightweight" }, { attachmentIds: ["cat_new"] }];
    expect(await submit()).toMatchObject({ replayed: true, detail: { thread: { id: threadId } } });
    for (const patch of [...changes, { anchor: { kind: "document", schemaVersion: 1, filePath: "west.html" } }]) {
      await expect(submit(patch)).rejects.toMatchObject({ statusCode: 409 });
    }
    const input = replyCommentSchema.parse(prose("One more island"));
    const original = await replyComment(visit(author), slug, threadId, input);
    await install(original.id, { type: "reply", threadId, ...input });
    const retry = (patch: object = {}) => replyComment(visit(author), slug, threadId,
      replyCommentSchema.parse({ ...input, bodyFormat: "plain", attachmentIds: [], ...patch }));
    expect((await retry()).id).toBe(original.id);
    for (const patch of changes) await expect(retry(patch)).rejects.toMatchObject({ statusCode: 409 });
    expect(await sql("SELECT id FROM comment_messages WHERE thread_id=$1", [threadId])).toHaveLength(2);
  });
});
