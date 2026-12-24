import { afterEach, describe, expect, it, vi } from "vitest";
import { apiAuditContext } from "@/lib/audit";
import { listVersions as listVersionRows, softDeleteSite } from "@/lib/db-sites";
import { publicationPolicy } from "@/lib/publication-policy";
import { publish, type Publication } from "@/lib/publishing";
import { createSite, editSite, forkSite, replaceDocument, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { getPublisher, getCleanup } from "@/lib/storage";
import type { Site, UploadInput } from "@/lib/types";
import { folderFiles, minimalPdf, testAudit } from "./helpers";

afterEach(() => { vi.restoreAllMocks(); });

const page = (body: string): UploadInput => ({ mode: "paste", html: `<title>t</title>${body}` });
const folder: UploadInput = { mode: "folder", files: folderFiles({ "index.html": "<title>t</title>v1", "a.txt": "a" }) };
const pdf: UploadInput = { mode: "file", filename: "a.pdf", bytes: minimalPdf("one") };

function authorized(site: Pick<Site, "editToken">) {
  return apiAuditContext(new Request("http://localhost/api/v1/artifacts", { headers: { "x-edit-token": site.editToken } }), { kind: "legacy-token", userId: null, anonId: null });
}
const trees = async () => (await getCleanup().listStoredVersions()).map(tree => tree.versionId).sort();

type Path = [name: string, source: UploadInput, publish: (site: Site, versionId: string) => Promise<unknown>];
const paths: Path[] = [
  ["single-file edit", page("v1"), site => editSite(site.slug, { content: "v2" }, authorized(site))],
  ["folder edit", folder, site => editSite(site.slug, { path: "a.txt", content: "b" }, authorized(site))],
  ["capabilities-only edit", page("v1"), (site, id) => editSite(site.slug, { capabilities: { db: {} } }, authorized(site), id)],
  ["site replacement", page("v1"), site => replaceSiteContent(site.slug, page("v2"), authorized(site))],
  ["document replacement", pdf, site => replaceDocument(site.slug, pdf, authorized(site))],
  ["rollback", page("v1"), (site, id) => rollbackTo(site.slug, id, authorized(site))],
  ["creation", page("v1"), site => createSite(page("other"), {}, authorized(site))],
];

describe("a publication that does not commit leaves no files behind", () => {
  it.each(paths)("%s, when the transaction is refused", async (_name, source, publish) => {
    const { site, version } = await createSite(source);
    const before = await trees();
    vi.spyOn(publicationPolicy, "commitVersion").mockRejectedValue(new Error("refused"));
    await expect(publish(site, version.id)).rejects.toThrow("refused");
    expect(await trees()).toEqual(before);
    expect(await listVersionRows(site.id)).toHaveLength(1);
  });

  it.each(paths.filter(([name]) => name !== "creation"))("%s, when the files are only partly written", async (_name, source, publish) => {
    const { site, version } = await createSite(source);
    const before = await trees();
    const storage = getPublisher();
    const { writeVersionFiles, copyVersionTree } = storage;
    vi.spyOn(storage, "writeVersionFiles").mockImplementation(async (...args) => {
      await writeVersionFiles.apply(storage, args);
      throw new Error("disk full");
    });
    vi.spyOn(storage, "copyVersionTree").mockImplementation(async (...args) => {
      await copyVersionTree.apply(storage, args);
      throw new Error("disk full");
    });
    await expect(publish(site, version.id)).rejects.toThrow("disk full");
    expect(await trees()).toEqual(before);
  });

  it.each([
    ["edit", (site: Site) => editSite(site.slug, { content: "v2" }, testAudit())],
    ["replacement", (site: Site) => replaceSiteContent(site.slug, page("v2"), testAudit())],
    ["rollback", (site: Site, id: string) => rollbackTo(site.slug, id)],
  ])("%s, when the site is deleted meanwhile", async (_name, publish) => {
    const { site, version } = await createSite(page("v1"));
    const before = await trees();
    const storage = getPublisher();
    const { writeVersionFiles, copyVersionTree } = storage;
    vi.spyOn(storage, "writeVersionFiles").mockImplementation(async (...args) => {
      await softDeleteSite(site.id);
      return writeVersionFiles.apply(storage, args);
    });
    vi.spyOn(storage, "copyVersionTree").mockImplementation(async (...args) => {
      await softDeleteSite(site.id);
      return copyVersionTree.apply(storage, args);
    });
    expect(await publish(site, version.id)).toBeNull();
    expect(await trees()).toEqual(before);
  });

  it("rollback, when the copy cannot be measured", async () => {
    const { site, version } = await createSite(page("v1"));
    const before = await trees();
    vi.spyOn(getPublisher(), "measureVersion").mockRejectedValue(new Error("unreadable"));
    await expect(rollbackTo(site.slug, version.id, authorized(site))).rejects.toThrow("unreadable");
    expect(await trees()).toEqual(before);
  });

  it("fork, when the transaction is refused", async () => {
    const { site } = await createSite(page("v1"));
    const before = await trees();
    vi.spyOn(publicationPolicy, "commitVersion").mockRejectedValue(new Error("refused"));
    await expect(forkSite(site.slug, {}, authorized(site), site.currentVersionId)).rejects.toThrow("refused");
    expect(await trees()).toEqual(before);
  });
});

it("a rollback over a concurrent save keeps that save in the history", async () => {
  const { site, version } = await createSite(page("v1"));
  const storage = getPublisher();
  const { copyVersionTree } = storage;
  let saved: string | undefined;
  vi.spyOn(storage, "copyVersionTree").mockImplementationOnce(async (...args) => {
    const edit = await editSite(site.slug, { content: "concurrent" }, authorized(site));
    saved = edit && "version" in edit ? edit.version.id : undefined;
    return copyVersionTree.apply(storage, args);
  });
  const rolled = await rollbackTo(site.slug, version.id, authorized(site));
  expect((await listVersionRows(site.id)).map(row => row.id)).toEqual([rolled!.version.id, saved, version.id]);
});

describe("publish", () => {
  function publication(commit: Publication<string>["commit"] = async () => "applied") {
    return {
      stage: async () => "revision",
      commit: vi.fn(commit),
      staged: { isCommitted: vi.fn(async () => false), remove: vi.fn(async () => {}) },
      afterCommit: vi.fn(),
    };
  }
  const refuse = (message: string) => async () => { throw new Error(message); };

  it("commits the staged revision against the expected version, then starts follow-up work", async () => {
    const p = publication();
    expect(await publish(p, "ver_1")).toBe("applied");
    expect(p.commit).toHaveBeenCalledExactlyOnceWith("revision", "ver_1");
    expect(p.afterCommit).toHaveBeenCalledOnce();
    expect(p.staged.remove).not.toHaveBeenCalled();
  });

  it.each(["stale", "gone"] as const)("removes the staged files and starts no follow-up work when the commit is %s", async outcome => {
    const p = publication(async () => outcome);
    expect(await publish(p, "ver_1")).toBe(outcome);
    expect(p.staged.remove).toHaveBeenCalledOnce();
    expect(p.afterCommit).not.toHaveBeenCalled();
  });

  it("keeps the files of a commit that succeeded but reported an error", async () => {
    const p = publication(refuse("connection lost"));
    p.staged.isCommitted.mockResolvedValue(true);
    await expect(publish(p)).rejects.toThrow("connection lost");
    expect(p.staged.remove).not.toHaveBeenCalled();
  });

  it("keeps the files, and the original error, when it cannot tell whether the commit succeeded", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const p = publication(refuse("connection lost"));
    p.staged.isCommitted.mockRejectedValue(new Error("still down"));
    await expect(publish(p)).rejects.toThrow("connection lost");
    expect(p.staged.remove).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
  });

  it("leaves files owned by an upload session in place for a retry", async () => {
    await expect(publish({ ...publication(refuse("busy")), staged: undefined })).rejects.toThrow("busy");
  });
});
