import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updateSiteVisibility } from "./fixtures/stored";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertPublishToken, upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSiteBySlug } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { hashTokenSecret } from "@/lib/publish-token";
import { saveSiteViewerAccess } from "@/lib/sharing/viewer-access";
import { createSite, editSite } from "@/lib/sites";
import { hashToken } from "@/lib/share";
import { __resetStorageForTests, getStorage } from "@/lib/storage";
import { GET as TEXT } from "@/lib/application/site-text";
import { GET as GREP } from "@/lib/application/find-in-files";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { sliceWholeText, decodeBytePage } from "@/lib/retrieval/read";
import { flushAfterResponseForTests as flushTextIndexForTests } from "@/lib/deferred-work";
import { folderFiles, testAudit } from "./helpers";

const dirs: string[] = [];
beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), "retrieval-read-"));
  dirs.push(dir);
  process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_CREATE_POLICY = "open";
  process.env.RESLOPE_DEFAULT_VISIBILITY = "private";
  process.env.RESLOPE_OIDC_ISSUER = "https://idp.example/oidc";
  process.env.RESLOPE_OIDC_CLIENT_ID = "cid";
  process.env.RESLOPE_OIDC_CLIENT_SECRET = "secret";
  __resetRateLimitForTests();
});
afterEach(async () => {
  await closeDbForTests();
  __resetStorageForTests();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.RESLOPE_DATA_DIR;
  delete process.env.RESLOPE_CREATE_POLICY;
  for (const key of ["RESLOPE_DEFAULT_VISIBILITY", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET"]) delete process.env[key];
});

const B = "http://localhost";
const user = async (subject = "u1") => (await upsertUser({ authProvider: "t", providerSubject: subject, email: `${subject}@example.net`, emailVerified: true })).id;
async function bearerFor(userId: string): Promise<Record<string, string>> {
  const secret = `ahp_${userId}`;
  await insertPublishToken({ id: hashTokenSecret(secret), userId, name: "t", createdAt: Date.now() });
  return { authorization: `Bearer ${secret}` };
}
const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
interface ReadAnswer { text: string; at: string; next?: string; total: number; chars: number; truncated?: boolean; file: string | null; changed?: true; notice?: string; url?: string }
const read = async (slug: string, headers: Record<string, string> = {}, query = ""): Promise<{ status: number; body: ReadAnswer & Record<string, unknown> }> => {
  const res = await TEXT(new Request(`${B}/api/v1/artifacts/${slug}/text${query}`, { headers }), { params: Promise.resolve({ slug }) });
  return { status: res.status, body: await res.json() as ReadAnswer & Record<string, unknown> };
};
function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

describe("whole-text paging", () => {
  it("pages over surrogate pairs without splitting or losing one", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { site } = await createSite({ mode: "paste", html: page("Emoji", `<p>${"A😀B".repeat(40)}</p>`) }, { ownerId: owner });
    const full = await read(site.slug, auth, "?max_chars=300000");
    expect(full.status).toBe(200);
    expect("next" in full.body).toBe(false);
    expect("truncated" in full.body).toBe(false);
    const parts: string[] = [];
    let pageResult = await read(site.slug, auth, "?max_chars=3");
    for (let guard = 0; guard < full.body.total + 2; guard++) {
      expect(hasLoneSurrogate(pageResult.body.text), `page ${guard}`).toBe(false);
      parts.push(pageResult.body.text);
      if (pageResult.body.next === undefined) break;
      if (guard === full.body.total + 1) throw new Error("paging did not terminate");
      pageResult = await read(site.slug, auth, `?at=${encodeURIComponent(pageResult.body.next)}&max_chars=3`);
    }
    expect(parts.join("")).toBe(full.body.text);
    const pairAt = full.body.text.indexOf("😀");
    const mid = await read(site.slug, auth, `?offset=${pairAt + 1}&max_chars=4`);
    expect(mid.body.text.startsWith("😀")).toBe(true);
    expect(mid.body.at).toContain(`@${pairAt}#`);
  });

  it("answers locators, changed flag, and contract errors", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { site } = await createSite({ mode: "paste", html: page("Report", `<p>${"word ".repeat(30)}</p>`) }, { ownerId: owner });
    const first = await read(site.slug, auth, "?max_chars=10");
    expect(first.body.at).toMatch(/^text:file\/@0#[0-9a-f]{6}$/);
    expect(first.body.next).toMatch(/^text:file\/@10#[0-9a-f]{6}$/);
    expect(first.body.total).toBe(first.body.chars);
    const fullText = (await read(site.slug, auth, "?max_chars=300000")).body.text;
    const second = await read(site.slug, auth, `?at=${encodeURIComponent(first.body.next!)}&max_chars=10`);
    expect(second.body.text).toBe(fullText.slice(10, 20));
    const stale = await read(site.slug, auth, `?at=${encodeURIComponent(first.body.next!.replace(/#[0-9a-f]{6}$/, "#000000"))}&max_chars=10`);
    expect(stale.status).toBe(200);
    expect(stale.body).toMatchObject({ changed: true, text: second.body.text });
    expect(second.body.changed).toBeUndefined();
    const out = await read(site.slug, auth, `?offset=${first.body.total + 1}`);
    expect(out.status).toBe(400);
    expect(out.body).toMatchObject({ code: "offset_out_of_range", total: first.body.total });
    expect(String(out.body.hint)).toContain("below the total");
    expect((out.body.next as unknown as { op: string }).op).toBe("read");
    expect(String(out.body.message)).toContain("out of range");
    expect(out.body.error).toBeUndefined();
    expect((out.body.next as unknown as { args: Record<string, unknown> }).args).toMatchObject({ slug: site.slug, offset: 0 });
    const end = await read(site.slug, auth, `?offset=${first.body.total}`);
    expect(end.status).toBe(200);
    expect(end.body).toMatchObject({ text: "", total: first.body.total });
    expect(end.body.next).toBeUndefined();
    expect((await read(site.slug, auth, "?offset=-1")).status).toBe(400);
    expect((await read(site.slug, auth, "?offset=1.5")).status).toBe(400);
    expect((await read(site.slug, auth, `?offset=1&at=${encodeURIComponent(first.body.at)}`)).status).toBe(400);
    expect((await read(site.slug, auth, "?at=nonsense")).status).toBe(400);
    const perFile = await read(site.slug, auth, "?at=text%3Afile%2Fdata.txt%400%23abc123");
    expect(perFile.status).toBe(404);
    expect(String(perFile.body.error)).toContain("extracted text not found");
    expect((await read(site.slug, auth, "?max_chars=300001")).status).toBe(400);
  });
});

describe("original-file paging", () => {
  const mixedLine = "abcd é中😀 xyz\n";
  function mixedBytes(target: number): { text: string; bytes: Uint8Array } {
    const lineBytes = new TextEncoder().encode(mixedLine).byteLength;
    const text = mixedLine.repeat(Math.ceil(target / lineBytes));
    return { text, bytes: new TextEncoder().encode(text) };
  }

  it("rebuilds a 1 MB file byte for byte through bounded ranges, multi-byte edges included", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { text, bytes } = mixedBytes(1_000_000);
    expect(bytes.byteLength).toBeGreaterThanOrEqual(1_000_000);
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": page("Big", "<p>x</p>"), "data.txt": text }) }, { ownerId: owner });
    await flushTextIndexForTests();
    const storage = getStorage();
    const windows: Array<[number, number]> = [];
    const originalRange = storage.readRange.bind(storage);
    const rangeSpy = vi.spyOn(storage, "readRange").mockImplementation(async (...args) => {
      if (args[2] === "data.txt") windows.push([args[3], args[4]]);
      return originalRange(...args);
    });
    const readSpy = vi.spyOn(storage, "read");
    try {
      const parts: string[] = [];
      let current = await read(site.slug, auth, "?file=data.txt&offset=0&max_chars=10000");
      for (let guard = 0; current.body.next !== undefined; guard++) {
        expect(guard).toBeLessThan(300);
        parts.push(current.body.text);
        expect(current.body.total).toBe(bytes.byteLength);
        current = await read(site.slug, auth, `?at=${encodeURIComponent(current.body.next)}&max_chars=10000`);
      }
      parts.push(current.body.text);
      expect(new TextEncoder().encode(parts.join(""))).toEqual(bytes);
      expect(parts.length).toBeGreaterThan(50);
      expect(readSpy).not.toHaveBeenCalled();
      for (const [start, end] of windows) expect(end - start + 1).toBeLessThanOrEqual(10_003);
    } finally { rangeSpy.mockRestore(); readSpy.mockRestore(); }
  });

  it("preserves malformed UTF-8 when following source continuations", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const bytes = Uint8Array.of(0x61, 0x80, 0xe2, 0x82, 0x62, 0xc2, 0x80, 0x80, 0x63);
    const { site } = await createSite({ mode: "folder", files: [
      ...folderFiles({ "index.html": page("Malformed", "<p>x</p>") }),
      { relpath: "broken.txt", bytes },
    ] }, { ownerId: owner });
    let current = await read(site.slug, auth, "?file=broken.txt&offset=0&max_chars=1");
    let text = current.body.text;
    for (let i = 0; current.body.next; i++) {
      expect(i).toBeLessThan(bytes.length);
      current = await read(site.slug, auth, `?at=${encodeURIComponent(current.body.next)}&max_chars=1`);
      expect(current.status).toBe(200);
      text += current.body.text;
    }
    expect(text).toBe(new TextDecoder().decode(bytes));
  });

  it("holds back a trailing partial sequence and drops mid-character starts", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const content = `${"x".repeat(10)}😀${"y".repeat(20)}`;
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": page("Edge", "<p>x</p>"), "edge.txt": content }) }, { ownerId: owner });
    const first = await read(site.slug, auth, "?file=edge.txt&offset=0&max_chars=12");
    expect(first.body.text).toBe("x".repeat(10));
    expect(first.body.next).toBe("source:edge.txt@10");
    const second = await read(site.slug, auth, `?at=${encodeURIComponent(first.body.next!)}&max_chars=12`);
    expect(second.body.text).toBe(`😀${"y".repeat(8)}`);
    expect(second.body.next).toBe("source:edge.txt@22");
    const mid = await read(site.slug, auth, "?file=edge.txt&offset=12&max_chars=5");
    expect(mid.body).toMatchObject({ text: "yyy", at: "source:edge.txt@12", total: 34 });
    expect(mid.body.next).toBe("source:edge.txt@17");
    const tiny = await read(site.slug, auth, "?file=edge.txt&offset=10&max_chars=1");
    expect(tiny.body.text).toBe("😀");
    expect(tiny.body.next).toBe("source:edge.txt@14");
  });

  it("keeps the source gate for locators and answers file range errors", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": page("App", "<p>ui</p>"), "app.js": "console.log('hi')" }) }, { ownerId: owner });
    await updateSiteVisibility(site.id, "public");
    const refused = await read(site.slug, {}, "?at=source%3Aapp.js%400");
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      code: "source_access_required",
      hint: "The text scope is open. Continue with extracted text.",
      next: { op: "read", args: { slug: site.slug } },
    });
    expect(String(refused.body.message)).toContain("Source access is required");
    expect((refused.body.next as unknown as { args: Record<string, unknown> }).args.version_id).toBeTruthy();
    expect((await read(site.slug, {}, "?file=app.js")).status).toBe(403);
    const reader = await bearerFor(await user("reader2"));
    expect((await read(site.slug, reader, "?at=source%3Aapp.js%400")).status).toBe(200);
    await saveSiteViewerAccess(rbacQuery, site.id, "view", null, 1);
    expect((await read(site.slug, reader, "?at=source%3Aapp.js%400")).body.code).toBe("source_access_required");
    expect((await read(site.slug, reader)).status).toBe(200);
    const viaLocator = await read(site.slug, auth, "?at=source%3Aapp.js%404&file=app.js&max_chars=5");
    expect(viaLocator.status).toBe(200);
    expect(viaLocator.body.text).toBe("ole.l");
    expect((await read(site.slug, auth, "?at=source%3Aapp.js%404&file=other.js")).status).toBe(400);
    const out = await read(site.slug, auth, "?file=app.js&offset=9999");
    expect(out.status).toBe(400);
    expect(out.body).toMatchObject({ code: "offset_out_of_range", total: 17 });
    const end = await read(site.slug, auth, "?file=app.js&offset=17");
    expect(end.status).toBe(200);
    expect(end.body).toMatchObject({ text: "", total: 17 });
    expect(end.body.next).toBeUndefined();
  });
});

describe("review fixes: legacy file reads, grep locators, shares and versions", () => {
  it("unpaged file reads count characters exactly as before (100-character CJK file)", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const content = "中".repeat(100);
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": page("CJK", "<p>x</p>"), "cjk.txt": content }) }, { ownerId: owner });
    const legacy = await read(site.slug, auth, "?file=cjk.txt&max_chars=50");
    expect(legacy.status).toBe(200);
    expect(legacy.body.text).toBe("中".repeat(50));
    expect(legacy.body.chars).toBe(100);
    expect(legacy.body.truncated).toBe(true);
    expect(legacy.body.at).toBe("source:cjk.txt@0");
    expect(legacy.body.next).toBe("source:cjk.txt@150");
    const whole = await read(site.slug, auth, "?file=cjk.txt&max_chars=300000");
    expect(whole.body.text).toBe(content);
    expect(whole.body.chars).toBe(100);
    expect(whole.body.truncated).toBeUndefined();
    expect(whole.body.next).toBeUndefined();
    const paged = await read(site.slug, auth, "?file=cjk.txt&offset=0&max_chars=50");
    expect(paged.body.text).toBe("中".repeat(16));
    expect(paged.body.total).toBe(300);
    expect(paged.body.chars).toBe(300);
    expect(paged.body.next).toBe("source:cjk.txt@48");
  });

  it("continues character-limited reads at the matching byte position", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { site } = await createSite({ mode: "folder", files: folderFiles({
      "index.html": page("Unicode", "<p>x</p>"),
      "bom.txt": "\uFEFFabc\uFEFFdef",
      "emoji.txt": "😀abc",
    }) }, { ownerId: owner });
    for (const [file, limit, firstText, nextAt, remainder] of [
      ["bom.txt", 3, "abc", 6, "\uFEFFdef"],
      ["emoji.txt", 1, "😀", 4, "abc"],
    ] as const) {
      const first = await read(site.slug, auth, `?file=${file}&max_chars=${limit}`);
      expect(first.body).toMatchObject({ text: firstText, next: `source:${file}@${nextAt}` });
      const back = await read(site.slug, auth, `?at=${encodeURIComponent(first.body.next!)}`);
      expect(back.body.text).toBe(remainder);
    }
  });

  it("reads back every locator grep emits, including .log and Makefile hits", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { site } = await createSite({ mode: "folder", files: folderFiles({
      "index.html": page("Logs", "<p>x</p>"),
      "notes.log": "first line\nneedle in the log\nlast\n",
      "Makefile": "build:\n\techo needle-in-make\n",
      "page.mdx": "# Title\nneedle in mdx\n",
    }) }, { ownerId: owner });
    for (const [file, marker] of [["notes.log", "needle in the log"], ["Makefile", "needle-in-make"], ["page.mdx", "needle in mdx"]] as const) {
      const grepRes = await GREP(new Request(`${B}/api/v1/artifacts/${site.slug}/grep?q=${encodeURIComponent(marker.split(" ")[0])}&in=source&file=${encodeURIComponent(file)}`, { headers: auth }), { params: Promise.resolve({ slug: site.slug }) });
      expect(grepRes.status).toBe(200);
      const grepBody = await grepRes.json() as { matches: { at: string; file: string }[] };
      const hit = grepBody.matches.find(m => m.file === file);
      expect(hit, file).toBeTruthy();
      const back = await read(site.slug, auth, `?at=${encodeURIComponent(hit!.at)}&max_chars=200`);
      expect(back.status, file).toBe(200);
      expect(back.body.text).toContain(marker);
    }
    expect((await read(site.slug, auth, "?file=notes.log")).status).toBe(415);
  });

  it("source locator through a view-only share token reaches text scope only", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": page("Shared", "<p>shared words</p>"), "app.js": "console.log('hi')" }) }, { ownerId: owner });
    const latest = (await getSiteBySlug(site.slug))!.currentVersionId;
    const token = createId("token");
    await createShare({ id: createId("share"), siteId: site.id, tokenHash: hashToken(token), policy: "public", mode: "view", versionId: latest, passcodeHash: null, label: null, createdBy: null, createdAnonId: null, expiresAt: null });
    const shareHeaders = { "x-artifact-share": token };
    expect((await read(site.slug, shareHeaders)).status).toBe(200);
    const refused = await read(site.slug, shareHeaders, "?at=source%3Aapp.js%400");
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("source_access_required");
    expect((await read(site.slug, auth, "?at=source%3Aapp.js%400")).status).toBe(200);
  });

  it("source locator reads the pinned version_id, not the latest", async () => {
    const owner = await user();
    const auth = await bearerFor(owner);
    const { site, version } = await createSite({ mode: "folder", files: folderFiles({ "index.html": page("Ver", "<p>x</p>"), "data.txt": "version-one-content" }) }, { ownerId: owner });
    await editSite(site.slug, { path: "data.txt", content: "version-two-content" }, testAudit());
    const pinned = await read(site.slug, auth, `?at=source%3Adata.txt%408&version_id=${version.id}&max_chars=9`);
    expect(pinned.status).toBe(200);
    expect(pinned.body.versionId).toBe(version.id);
    expect(pinned.body.text).toBe("one-conte");
    const latest = await read(site.slug, auth, "?at=source%3Adata.txt%408&max_chars=9");
    expect(latest.body.text).toBe("two-conte");
  });
});

describe("retrieval read core", () => {
  it("sliceWholeText and decodeBytePage keep their edges pure", () => {
    expect(sliceWholeText("ab😀cd", 3, 2)).toMatchObject({ text: "😀", start: 2, nextOffset: 4, total: 6 });
    expect(sliceWholeText("ab😀cd", 0, 3)).toMatchObject({ text: "ab", nextOffset: 2 });
    const emoji = new TextEncoder().encode("😀");
    expect(decodeBytePage(emoji.subarray(0, 2), 0, false)).toEqual({ text: "", consumed: 0 });
    expect(decodeBytePage(emoji, 0, false)).toEqual({ text: "😀", consumed: 4 });
    expect(decodeBytePage(new TextEncoder().encode("a😀b"), 2, true)).toMatchObject({ text: "b", consumed: 4 });
  });
});
