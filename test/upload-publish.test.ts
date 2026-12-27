import { zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { limits } from "@/lib/config";
import { upsertUser } from "@/lib/db-accounts";
import { mintSession } from "@/lib/session";
import { UPLOAD_SESSION_TTL_MS } from "@/lib/upload-session";
import { translatorFor } from "@reslope/contracts/i18n";
import { pickedFiles, pickedFolder, type Picked } from "@reslope/ui/upload/core/files";
import { createUploads, type UploadBrowser } from "@reslope/ui/upload/core/publish";
import { UploadProblem } from "@reslope/ui/upload/core/problem";
import { uploadBrowser } from "@reslope/ui/upload/browser-uploads";
import { isPost, isPut, uploadApi } from "./fixtures/upload-api";

const COMMIT = /^\/api\/v1\/uploads\/[^/]+\/commit$/, FILES = /^\/api\/v1\/uploads\/[^/]+\/files\//, CHUNKS = /^\/api\/v1\/uploads\/[^/]+\/chunks$/;
const MiB = 1024 * 1024;
const api = uploadApi();
const saved = new Map<string, string>();
let request: typeof fetch;
/** One open page. A second screen of the same visitor stands for the page after a reload. */
const screen = (changes: Partial<UploadBrowser> = {}, fetcher = request) => createUploads({
  ...uploadBrowser(fetcher), wait: async () => {},
  saved: { get: key => saved.get(key) ?? null, set: (key, value) => { saved.set(key, value); }, delete: key => { saved.delete(key); } }, ...changes,
}, translatorFor("en"));

const page = (name = "report.html", body = "<title>Report</title>") => pickedFiles([new File([body], name, { lastModified: 1 })]);
const folder = (): Picked => pickedFolder(["index.html", "style.css", "logo.svg"].map(name => ({ path: `site/${name}`, file: new File([name], name, { lastModified: 1 }) })));
// Made once: a ZIP holds the time it was made, so a later one is another file.
const zipped = zipSync({ "index.html": Buffer.from("<h1>Hi</h1>") }) as Uint8Array<ArrayBuffer>;
const archive = (body: string | Uint8Array<ArrayBuffer> = zipped) => pickedFiles([new File([body], "site.zip", { lastModified: 1 })]);
const problem = (kind: UploadProblem["kind"]) => expect.objectContaining({ kind });
/** The upload that the only saved entry names. */
const opened = () => [...saved.values()][0].split(" ")[2];
const big = () => page("large.html", "<title>Large</title>" + " ".repeat(21 * MiB));

beforeEach(async () => {
  api.reset(); saved.clear(); request = api.visitor();
  for (const table of ["package_jobs", "upload_sessions", "publish_operations"]) await rbacQuery(`DELETE FROM ${table}`);
  await rbacQuery("UPDATE sites SET deleted_at=1 WHERE deleted_at IS NULL");
});

it("sends the form of a small page in the order that the server knows a retry by", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ slug: "report" }, { status: 201 })), content = page();
  await screen({}, fetcher).publish({ content, title: "Report", draft: true });
  expect([...fetcher.mock.calls[0][1]!.body as FormData]).toEqual([
    ["mode", "file"], ["file", content.files[0].file], ["official", "false"], ["draft", "true"], ["title", "Report"],
  ]);
});

describe("a publication whose outcome is unknown", () => {
  it.each([
    ["a page", () => page(), isPost("/api/v1/artifacts")],
    ["a large page", big, isPost(COMMIT)],
    ["a folder", folder, isPost(COMMIT)],
    ["an archive", () => archive(), isPost(COMMIT)],
  ])("publishes %s once", async (_name, content, lost) => {
    const uploads = screen();
    api.loseAnswer(lost);
    await expect(uploads.publish({ content: content() })).rejects.toEqual(problem("unknown"));
    expect(await uploads.publish({ content: content() })).toBeTruthy();
    expect(await api.publishedTitles()).toHaveLength(1);
  });

  it("does not confuse a changed file with the lost one", async () => {
    const uploads = screen();
    api.loseAnswer(isPost("/api/v1/artifacts"));
    await expect(uploads.publish({ content: page() })).rejects.toThrow("Try again to check");
    await uploads.publish({ content: page("report.html", "<title>Another</title>") });
    expect(await api.publishedTitles()).toEqual(["Report", "Another"]);
  });

  it("publishes the same file twice when the person asked for it twice", async () => {
    const uploads = screen();
    await uploads.publish({ content: page() });
    await uploads.publish({ content: page() });
    expect(await api.publishedTitles()).toEqual(["Report", "Report"]);
  });

  it("gives a first-time guest the token to edit the page, also after a lost answer", async () => {
    const uploads = screen();
    api.loseAnswer(isPost("/api/v1/artifacts"), 1);
    await uploads.publish({ content: page() }).catch(() => {});
    expect(await uploads.publish({ content: page() })).toMatchObject({ slug: expect.any(String), editToken: expect.any(String) });
  });
});

describe("an app that was closed before the outcome was known", () => {
  const PAGE = isPost("/api/v1/artifacts");
  const lose = async (upload = { content: page() }, changes: Partial<UploadBrowser> = {}) => {
    api.loseAnswer(isPost(/^\/api\/v1\/(artifacts|uploads\/[^/]+\/commit)$/));
    await expect(screen(changes).publish(upload)).rejects.toEqual(problem("unknown"));
  };

  it.each([["a page", page], ["a large page", big], ["a folder", folder]])("finds the first publication of %s", async (_name, content) => {
    await lose({ content: content() });
    expect(await screen().publish({ content: content() })).toBeTruthy();
    expect(await api.publishedTitles()).toHaveLength(1);
    expect(saved.size).toBe(0);
  });

  it("forgets every clear answer, so the same page can be published twice on purpose", async () => {
    await screen().publish({ content: page() });
    expect(saved.size).toBe(0);
    await screen().publish({ content: page() });
    api.refuse(PAGE, 422);
    await expect(screen().publish({ content: page() })).rejects.toEqual(problem("refused"));
    expect(saved.size).toBe(0);
    await screen().publish({ content: folder() });
    await screen().publish({ content: folder() });
    expect(await api.publishedTitles()).toEqual(["Report", "Report", "site", "site"]);
  });

  it.each([["another content", { content: page("report.html", "<title>Other</title>") }], ["another title", { content: page(), title: "Other" }]])("does not take %s for the lost page", async (_name, other) => {
    await lose();
    await screen().publish(other);
    expect(await api.publishedTitles()).toEqual(["Report", "Other"]);
  });

  it.each([["a page", page], ["a large page", big], ["an archive", archive]])("asks again for a private start of %s, and takes the same file without it for another upload", async (_name, content) => {
    const starts: (string | null)[] = [], PUBLISH = /^\/api\/v1\/(artifacts|uploads\/[^/]+\/commit)$/;
    const { id } = await upsertUser({ authProvider: "phone", providerSubject: "start", email: "start@example.test", emailVerified: true });
    const { cookie } = await mintSession(new Request("http://localhost"), id);
    const watched = () => screen({ account: () => id }, (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (init?.method === "POST" && PUBLISH.test(url.pathname)) starts.push(url.searchParams.get("start"));
      return api.handle(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), origin: url.origin, cookie: cookie.split(";")[0] } }));
    });
    api.loseAnswer(isPost(PUBLISH));
    await expect(watched().publish({ content: content(), start: "private" })).rejects.toEqual(problem("unknown"));
    await watched().publish({ content: content() });
    expect(saved.size).toBe(1);
    expect(await watched().publish({ content: content(), start: "private" })).toBeTruthy();
    expect(saved.size).toBe(0);
    expect(starts.filter(start => start !== "private")).toEqual([null]);
    expect(await api.publishedTitles()).toHaveLength(2);
  });

  it("saves nothing that a person could read, and asks for nothing more", async () => {
    await screen().publish({ content: page() }); // Gives the guest an identity.
    api.log.length = 0;
    await lose({ content: page("secret plan.html"), title: "Secret" } as { content: Picked });
    expect(api.log.map(({ path }) => path)).toEqual(["/api/v1/artifacts"]);
    await lose({ content: folder() });
    const entries = [...saved].map(entry => entry.join(" "));
    expect(entries).toEqual([expect.stringMatching(/^anonymous:[0-9a-f]{64} \d+ [\w-]+ $/), expect.stringMatching(/^anonymous:[0-9a-f]{64} \d+ [\w-]+ ver_\w+$/)]);
  });

  it("forgets the upload before the server does", async () => {
    await lose();
    const [[name, entry]] = saved, [until, key] = entry.split(" ");
    expect(Number(until)).toBeLessThan(Date.now() + UPLOAD_SESSION_TTL_MS);
    saved.set(name, `${Date.now() - 1} ${key} `);
    await screen().publish({ content: page() });
    expect(await api.publishedTitles()).toHaveLength(2);
  });

  it("sends a page as before where the browser has no digest or no storage", async () => {
    for (const changes of [{ digest: async () => null }, { saved: { get: () => null, set() {}, delete() {} } }]) {
      await lose({ content: page() }, changes);
      expect(saved.size).toBe(0);
      expect(await screen(changes).publish({ content: page() })).toMatchObject({ slug: expect.any(String) });
    }
  });

  it("belongs to the person who sent it, also when that becomes known on the way", async () => {
    let person: string | null | undefined = null;
    const uploads = screen({ account: () => person }), sent = api.hold(PAGE), first = uploads.publish({ content: page() });
    await sent.arrived;
    expect([...saved.keys()]).toEqual([expect.stringMatching(/^anonymous:/)]);
    person = "ann";
    sent.release();
    await first;
    expect(saved.size).toBe(0);
  });

  it("is not remembered while the person is not known, but goes on in the open app", async () => {
    let person: string | undefined;
    const uploads = screen({ account: () => person });
    api.loseAnswer(PAGE);
    await expect(uploads.publish({ content: page() })).rejects.toEqual(problem("unknown"));
    expect(saved.size).toBe(0);
    person = "ann";
    await uploads.publish({ content: page() });
    expect(await api.publishedTitles()).toEqual(["Report"]);
    expect(saved.size).toBe(0);
  });

  it("starts anew when a visitor whose cookies were cleared finds what the last one left", async () => {
    await lose({ content: big() });
    request = api.visitor();
    expect(await screen().publish({ content: big() })).toMatchObject({ slug: expect.any(String) });
    expect(await api.publishedTitles()).toHaveLength(2);
    expect(saved.size).toBe(0);
  });

  it.each([["a page", page], ["a large page", big], ["a folder", folder], ["an archive", archive]])("keeps two people who send %s in one browser apart", async (_name, content) => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); }, removeItem: (key: string) => { items.delete(key); } });
    try {
      const visitors = { ann: api.visitor(), bo: api.visitor() }, confirmPrevious = vi.fn(async () => true);
      const open = (person: keyof typeof visitors) => createUploads({ ...uploadBrowser(visitors[person], "", () => person), wait: async () => {} }, translatorFor("en"));
      const own = async () => { await api.publishedTitles(); return Number((await rbacQuery("SELECT COUNT(DISTINCT anon_owner_id) AS n FROM sites WHERE deleted_at IS NULL"))[0].n); };
      api.loseAnswer(isPost(/^\/api\/v1\/(artifacts|uploads\/[^/]+\/commit)$/));
      await expect(open("ann").publish({ content: content() })).rejects.toEqual(problem("unknown"));
      const kept = [...items];
      await open("bo").publish({ content: content() }, { confirmPrevious });
      expect(await own()).toBe(2);
      expect([...items]).toEqual(kept);
      await open("ann").publish({ content: content() }, { confirmPrevious });
      expect(await api.publishedTitles()).toHaveLength(2);
      expect(items.size).toBe(0);
      expect(confirmPrevious).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("an interrupted transfer", () => {
  it("repeats a cut file and goes on", async () => {
    api.loseRequest(isPut(FILES), 2);
    const progress: number[] = [];
    expect(await screen().publish({ content: folder(), title: "Folder" }, { progress: done => progress.push(done) })).toEqual({ job: expect.any(String) });
    expect(progress).toEqual([0, 10, 19, 27]);
    expect(await api.publishedTitles()).toEqual(["Folder"]);
  });

  it("sends only the missing files when the person tries again", async () => {
    const uploads = screen();
    api.loseRequest(({ method, path }) => method === "PUT" && path.endsWith("logo.svg"), 4);
    await expect(uploads.publish({ content: folder() })).rejects.toThrow("The upload stopped");
    api.log.length = 0;
    await uploads.publish({ content: folder() });
    expect(api.count(isPut(FILES))).toBe(1);
    expect(await api.publishedTitles()).toEqual(["site"]);
  });

  it("starts over when the server has forgotten the upload", async () => {
    const uploads = screen();
    api.loseAnswer(isPut(FILES), 4);
    await expect(uploads.publish({ content: folder() })).rejects.toEqual(problem("unknown"));
    await rbacQuery("DELETE FROM upload_sessions");
    await uploads.publish({ content: folder() });
    expect(await api.publishedTitles()).toHaveLength(1);
  });

  it("does not repeat a file that the server refuses", async () => {
    api.refuse(isPut(FILES), 400, { error: "File is too large" });
    await expect(screen().publish({ content: folder() })).rejects.toEqual(new UploadProblem("refused", "File is too large"));
    expect(api.count(isPut(FILES))).toBe(1);
  });

  it("refuses unsafe paths before it sends anything", async () => {
    for (const path of ["../index.html", "a/../index.html", "a\\index.html"]) {
      await expect(screen().publish({ content: { files: [{ path, file: new File(["x"], "index.html") }] } })).rejects.toEqual(problem("refused"));
    }
    expect(api.log).toEqual([]);
  });
});

describe("an archive", () => {
  const noise = () => { const bytes = new Uint8Array(4 * MiB + 1); for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i / 4096; return bytes; };

  it("is sent in parts of 4 MiB and continues after a reload", async () => {
    api.loseRequest(isPut(CHUNKS), 0);
    api.loseRequest(({ method, path }) => method === "PUT" && CHUNKS.test(path) && api.count(isPut(CHUNKS)) > 1, 4);
    await expect(screen().publish({ content: archive(noise()) })).rejects.toThrow("Choose the same file again to go on");
    const before = api.count(isPut(CHUNKS)), progress: number[] = [];
    expect(await screen().publish({ content: archive(noise()) }, { progress: done => progress.push(done) })).toEqual({ job: expect.any(String) });
    expect(api.count(isPut(CHUNKS)) - before).toBe(1);
    expect(progress).toEqual([0, 4 * MiB, 4 * MiB + 1]);
    expect(saved.size).toBe(0);
  });

  it("shows the earlier upload when it was submitted before the reload", async () => {
    api.loseAnswer(isPost(COMMIT));
    await expect(screen().publish({ content: archive() })).rejects.toEqual(problem("unknown"));
    const session = opened();
    expect(await screen().publish({ content: archive() })).toEqual({ job: session });
    expect(await api.publishedTitles()).toHaveLength(1);
  });

  it("is not sent again after a refusal, for example for want of space", async () => {
    api.refuse(isPost(COMMIT), 403, { error: "Storage limit reached" });
    await expect(screen().publish({ content: archive() })).rejects.toEqual(problem("refused"));
    expect(await screen().publish({ content: archive() })).toEqual({ job: expect.any(String) });
    expect(api.count(isPut(CHUNKS))).toBe(1);
    expect(saved.size).toBe(0);
  });

  it("recognises contents and choices, not only names", async () => {
    api.refuse(isPost(COMMIT), 503, {}, 3);
    const uploads = screen();
    for (const upload of [{ content: archive("one") }, { content: archive("two") }, { content: archive("one"), draft: true }]) await uploads.publish(upload).catch(() => {});
    expect(new Set(saved.keys()).size).toBe(3);
  });

  describe("without a digest", () => {
    const plain = { digest: async () => null };
    it("lets the server compare the parts it holds", async () => {
      api.refuse(isPost(COMMIT), 503);
      await screen(plain).publish({ content: archive() }).catch(() => {});
      await screen(plain).publish({ content: archive() });
      expect(await api.publishedTitles()).toHaveLength(1);
      expect(api.count(isPost("/api/v1/uploads"))).toBe(1);
    });
    it("starts over for a different archive of the same size", async () => {
      api.refuse(isPost(COMMIT), 503);
      await screen(plain).publish({ content: archive("one") }).catch(() => {});
      expect(await screen(plain).publish({ content: archive("two") })).toEqual({ job: expect.any(String) });
      expect(api.count(isPost("/api/v1/uploads"))).toBe(2);
    });
    it.each([[true, 1], [false, 2], [null, 1]])("asks whether a submitted archive is the same one (%s)", async (answer, uploads) => {
      api.loseAnswer(isPost(COMMIT));
      await screen(plain).publish({ content: archive() }).catch(() => {});
      const earlier = opened();
      const result = await screen(plain).publish({ content: archive() }, { confirmPrevious: async () => answer });
      expect(result).toEqual(answer === null ? null : { job: answer ? earlier : expect.not.stringMatching(earlier) });
      expect(api.count(isPost("/api/v1/uploads"))).toBe(uploads);
      expect(saved.size).toBe(answer === null ? 1 : 0);
    });
  });

  it("is refused above the server's limit, and accepted at it", async () => {
    const limit = vi.spyOn(limits, "archiveMaxBytes", "get").mockReturnValue(3);
    try {
      await expect(screen().publish({ content: archive("four") })).rejects.toThrow("This archive is larger than the server accepts.");
      expect(api.count(isPost("/api/v1/uploads"))).toBe(0);
      expect(await screen().publish({ content: archive("one") })).toEqual({ job: expect.any(String) });
    } finally { limit.mockRestore(); }
  });
});

describe("a new version", () => {
  const versions = async (slug: string) => Number((await rbacQuery("SELECT COUNT(*) AS n FROM versions v JOIN sites s ON s.id=v.site_id WHERE s.slug=$1", [slug]))[0].n);
  async function existing(content: Picked) {
    await screen().publish({ content });
    await api.publishedTitles();
    const [site] = await rbacQuery("SELECT slug,current_version_id FROM sites WHERE deleted_at IS NULL");
    api.log.length = 0;
    return { slug: String(site.slug), expected: String(site.current_version_id) };
  }

  it.each([["a page", () => page(), isPost(/\/versions$/)], ["a folder", folder, isPost(COMMIT)], ["an archive", () => archive(), isPost(COMMIT)]])("from %s is published once", async (_name, content, lost) => {
    const version = await existing(content());
    const uploads = screen(), next = { content: content(), version, official: false };
    api.loseAnswer(lost);
    await expect(uploads.publish(next)).rejects.toEqual(problem("unknown"));
    expect(await uploads.publish(next)).toMatchObject({ slug: version.slug, versionId: expect.any(String) });
    expect(await versions(version.slug)).toBe(2);
  });

  it.each([["a page", () => page()], ["a folder", folder]])("from %s never replaces one that someone else published", async (_name, content) => {
    const version = await existing(content());
    await screen().publish({ content: content(), version });
    await expect(screen().publish({ content: content(), version })).rejects.toEqual(problem("conflict"));
    expect(await versions(version.slug)).toBe(2);
  });

  it("reports the server's progress and waits through passing failures", async () => {
    const version = await existing(folder());
    const processing = vi.fn();
    const polling = ({ method, path }: { method: string; path: string }) => method === "GET" && path.startsWith("/api/v1/uploads/ver_");
    api.refuse(polling, 429); api.refuse(polling, 502); api.loseAnswer(polling);
    await screen().publish({ content: folder(), version }, { processing });
    expect(processing).toHaveBeenLastCalledWith(expect.objectContaining({ status: "completed" }));
  });

  it("asks the server to try again instead of sending the archive again", async () => {
    const version = await existing(archive());
    const uploads = screen(), next = { content: archive(), version };
    api.loseAnswer(isPost(COMMIT));
    await uploads.publish(next).catch(() => {});
    await rbacQuery("UPDATE package_jobs SET state='failed',retryable=1");
    api.log.length = 0;
    expect(await uploads.publish(next)).toMatchObject({ slug: version.slug });
    expect(api.count(isPost(/\/retry$/))).toBe(1);
    expect(api.count(({ method }) => method === "PUT")).toBe(0);
  });

  it("explains an archive that the server cannot open, and lets the person choose another", async () => {
    const version = await existing(folder());
    const uploads = screen();
    await expect(uploads.publish({ content: archive("not a zip"), version })).rejects.toEqual(problem("refused"));
    expect(await uploads.publish({ content: archive(), version })).toMatchObject({ slug: version.slug });
  });

  it("does not take a failed question about an earlier upload for a refusal", async () => {
    const version = await existing(folder());
    const uploads = screen(), next = { content: folder(), version };
    api.loseAnswer(isPost(COMMIT));
    await uploads.publish(next).catch(() => {});
    api.refuse(({ method }) => method === "GET", 400, { error: "Lookup failed" });
    await expect(uploads.publish(next)).rejects.toEqual(new UploadProblem("unknown", "Lookup failed"));
    await uploads.publish(next);
    expect(await versions(version.slug)).toBe(2);
  });
});

describe("a refusal", () => {
  const details = { kind: "bytes", limit: 1024, used: 900, requested: 200 };
  const answer = async (status: number, body: object) => {
    api.refuse(isPost("/api/v1/artifacts"), status, body);
    return await screen().publish({ content: page() }).catch(error => error) as UploadProblem;
  };
  it("carries checked quota numbers", async () => {
    expect(await answer(403, { error: "Storage limit reached", code: "quota_exceeded", details })).toMatchObject({ kind: "quota", quota: details, message: "Storage limit reached" });
    expect((await answer(403, { code: "forbidden", details })).quota).toBeUndefined();
    expect((await answer(403, { code: "quota_exceeded", details: { ...details, limit: -1 } })).quota).toBeUndefined();
    expect((await answer(403, { code: "quota_exceeded" })).quota).toBeUndefined();
  });
  it.each([[400, "refused"], [401, "refused"], [413, "refused"], [422, "refused"], [408, "unknown"], [429, "unknown"], [500, "unknown"], [503, "unknown"]] as const)("tells %i apart (%s)", async (status, kind) => {
    expect(await answer(status, { error: "Reason" })).toMatchObject({ kind, message: "Reason" });
  });
  it("replaces an internal error with advice and names a wordless status", async () => {
    expect((await answer(500, { error: "internal error" })).message).toContain("The server could not process this upload.");
    expect((await answer(413, {})).message).toBe("Publish failed (413)");
  });
});

describe("an upload that a person agreed to for some readers", () => {
  it.each([["a page", page, isPost("/api/v1/artifacts")], ["an archive", archive, isPost(COMMIT)]])("starts again for others after %s was refused", async (_name, content, sent) => {
    const paths: string[] = [], uploads = screen({}, (input, init) => { paths.push(String(input)); return request(input, init); });
    api.refuse(sent, 409, { code: "access_changed", error: "Changed" });
    await expect(uploads.publish({ content: content(), access: "studio:private" })).rejects.toEqual(problem("access"));
    expect(saved.size).toBe(0);
    expect(await uploads.publish({ content: content(), access: "anonymous:public" })).toBeTruthy();
    const asked = paths.filter(path => path.includes("expected_access")).map(path => new URL(path, "http://localhost").searchParams.get("expected_access"));
    // A first-time visitor gets an identity by opening an upload, and then sends the page again.
    expect([...new Set(asked)]).toEqual(["studio:private", "anonymous:public"]);
    expect(paths.filter(path => path === "/api/v1/uploads").length).toBe(content === page ? 1 : 2);
  });
});
