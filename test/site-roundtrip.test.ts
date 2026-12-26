import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { beforeEach, expect, it, vi } from "vitest";
import { POST as edit } from "@/lib/application/edit";
import { POST as upload } from "@/lib/application/versions";
import { closeDbForTests } from "@/lib/db";
import { getSite, getVersion, listVersions, softDeleteSite } from "@/lib/db-sites";
import { commitUploadedVersion, createSite, editSite, exportSiteZip, replaceSiteContent } from "@/lib/sites";
import { __resetStorageForTests, getCleanup, getPublisher } from "@/lib/storage";
import { resolveUploadTarget } from "@/lib/submission";
import type { Site } from "@/lib/types";
import { createUploadSession, recordUploadedFile } from "@/lib/upload-session";
import { committed, minimalPdf, testAudit } from "./helpers";

beforeEach(async () => {
  const directory = await mkdtemp(join(tmpdir(), "version-export-"));
  vi.stubEnv("RESLOPE_DATA_DIR", directory);
  __resetStorageForTests();
  return async () => {
    await closeDbForTests();
    vi.unstubAllEnvs();
    __resetStorageForTests();
    await rm(directory, { force: true, recursive: true });
  };
});

const actor = testAudit({ actor: { kind: "anon", userId: null, anonId: "anon_agent" }, userAgent: "vitest" });
const html = (text: string) => "<html><head></head><body>" + text + "</body></html>";
const original = { "index.html": html("v1"), "assets/app.css": "body{color:red}" };

function tree(entries: Record<string, string>) {
  const files = Object.entries(entries).map(([relpath, value]) => ({ relpath, bytes: Buffer.from(value) }));
  return { mode: "folder" as const, files };
}
const folder = () => createSite({ ...tree(original), title: "往返站" }, {}, actor);
const single = (text: string) => createSite({ mode: "paste", html: html(text) }, {}, actor);

async function checkStored(site: Site, ...versions: string[]) {
  const saved = await getSite(site.id);
  expect(saved?.currentVersionId).toBe(versions[0]);
  expect(saved?.editToken).toBe(site.editToken);
  expect((await listVersions(site.id)).map(row => row.id)).toEqual(versions);

  const disk = (await getCleanup().listStoredVersions()).filter(row => row.siteId === site.id);
  expect(disk).toHaveLength(versions.length);
  for (const versionId of versions) expect(disk).toContainEqual(expect.objectContaining({ versionId }));
}

async function checkExport(site: Site, id: string, expected: Record<string, string>) {
  const archive = await exportSiteZip(site.slug);
  expect(archive?.versionId).toBe(id);
  expect(archive?.filename).toBe(site.slug + "-" + id + ".zip");
  const files = Object.entries(unzipSync(archive!.bytes));
  expect(Object.fromEntries(files.map(([path, bytes]) => [path, Buffer.from(bytes).toString("utf8")]))).toEqual(expected);
}

it("exports the folder and its matching version ID together", async () => {
  const { site, version } = await folder();
  await checkExport(site, version.id, original);
});

it("cannot export a missing slug", async () => {
  expect(await exportSiteZip("no-such-slug")).toBeNull();
});

it("stops exporting a deleted site", async () => {
  const { site } = await folder();
  await softDeleteSite(site.id);
  expect(await exportSiteZip(site.slug)).toBeNull();
});

it("adds exactly one revision for a replacement with two changes and a new script", async () => {
  const { site, version } = await folder();
  const revised = {
    "index.html": html("v2"), "assets/app.css": "body{color:blue}", "assets/new.js": "console.log(2)",
  };
  const saved = committed(await replaceSiteContent(site.slug, tree(revised), actor, version.id));
  expect(saved.site.id).toBe(site.id);
  await checkStored(site, saved.version.id, version.id);
  expect(await getVersion(version.id)).not.toBeNull();
  await checkExport(site, saved.version.id, revised);
});

it.each(["folder", "single"])("retains only the original and the winning %s save", async kind => {
  const { site, version } = kind === "folder" ? await folder() : await single("v1");
  const save = (text: string, base?: string) => {
    const content = html(text);
    if (kind === "folder") {
      const input = tree({ "index.html": content });
      return base === undefined ? replaceSiteContent(site.slug, input, actor)
        : replaceSiteContent(site.slug, input, actor, base);
    }
    return base === undefined ? editSite(site.slug, { content }, actor) : editSite(site.slug, { content }, actor, base);
  };
  await checkStored(site, version.id);
  const winner = committed(await save("theirs"));
  await checkStored(site, winner.version.id, version.id);
  expect(await save("mine", version.id)).toEqual({ conflict: true, currentVersionId: winner.version.id });
  await checkStored(site, winner.version.id, version.id);
  await checkExport(site, winner.version.id, { "index.html": html("theirs") });
});

it("refuses to turn a folder into a pasted page", async () => {
  const { site, version } = await folder();
  const paste = { mode: "paste" as const, html: html("single now?") };
  await expect(replaceSiteContent(site.slug, paste, actor)).rejects.toThrow(/shape cannot change/);
  await checkStored(site, version.id);
});

/** What a page over the request limit becomes: it arrives in parts, as a folder with one file. */
const largePage = (path: string) => createSite({ ...tree({ [path]: html("large") }), title: "Large page" }, {}, actor);

it.each(["report.html", "index.html"])("replaces a folder that is only %s with a pasted page and keeps the name", async path => {
  const { site, version } = await largePage(path);
  expect(site.kind).toBe("folder");
  const saved = committed(await replaceSiteContent(site.slug, { mode: "paste", html: html("small") }, actor));
  expect(saved.version).toMatchObject({ entry: path, fileCount: 1 });
  expect(saved.site.kind).toBe("folder");
  await checkStored(site, saved.version.id, version.id);
  await checkExport(site, saved.version.id, { [path]: html("small") });

  const again = await post(site, "versions", { mode: "paste", html: html("smaller") }, version.id);
  expect(again.status).toBe(409);
  await checkStored(site, saved.version.id, version.id);
});

it("does not put a pasted page over files that arrive while it is saved", async () => {
  const { site, version } = await largePage("report.html");
  const storage = getPublisher(), write = storage.writeVersionFiles.bind(storage);
  let more = "";
  const spy = vi.spyOn(storage, "writeVersionFiles").mockImplementationOnce(async (...args) => {
    more = committed(await replaceSiteContent(site.slug, tree(original), actor)).version.id;
    return write(...args);
  });
  const late = await replaceSiteContent(site.slug, { mode: "paste", html: html("small") }, actor);
  spy.mockRestore();
  expect(late).toEqual({ conflict: true, currentVersionId: more });
  await checkStored(site, more, version.id);
  await checkExport(site, more, original);
});

it("keeps refusing a pasted page once the folder has a second file", async () => {
  const { site, version } = await largePage("report.html");
  const more = committed(await replaceSiteContent(site.slug, tree(original), actor));
  await expect(replaceSiteContent(site.slug, { mode: "paste", html: html("small") }, actor, more.version.id)).rejects.toThrow(/shape cannot change/);
  await checkStored(site, more.version.id, version.id);
});

it("accepts a page that grew over the request limit and arrives in parts", async () => {
  const { site, version } = await single("small");
  const session = await createUploadSession({ ownerKey: "a:agent", siteId: site.id, targetSlug: site.slug });
  const bytes = Buffer.from(html("large"));
  await getPublisher().writeFileToVersion(site.id, session.versionId, "index.html", bytes);
  await recordUploadedFile(session, "index.html", bytes.length);
  const target = resolveUploadTarget(["index.html"], site.kind);
  const saved = await commitUploadedVersion(new Request("https://x/"), { session, ctx: actor, ...target });
  expect(saved.kind).toBe("single");
  await checkStored(site, session.versionId, version.id);
  const small = committed(await replaceSiteContent(site.slug, { mode: "paste", html: html("small again") }, actor));
  await checkExport(site, small.version.id, { "index.html": html("small again") });
});

it("refuses a document as a replacement for an HTML tree", async () => {
  const { site, version } = await folder();
  const pdf = { mode: "file" as const, filename: "review.pdf", bytes: minimalPdf("Review") };
  await expect(replaceSiteContent(site.slug, pdf, actor)).rejects.toThrow(/cannot be a single document/);
  await checkStored(site, version.id);
});

it.each(["current ID", "no precondition"])("saves a single file with %s", async condition => {
  const { site, version } = await single("v1");
  const change = { content: html("v2") };
  const saved = committed(await (condition === "current ID"
    ? editSite(site.slug, change, actor, version.id)
    : editSite(site.slug, change, actor)));
  await checkStored(site, saved.version.id, version.id);
});

function post(site: Site, route: "versions" | "edit", input: object, base?: string) {
  const url = new URL("https://x/api/v1/artifacts/" + site.slug + "/" + route);
  if (base !== undefined) url.searchParams.set("expected_version", base);
  const request = new Request(url, {
    method: "POST", body: JSON.stringify(input),
    headers: { "x-edit-token": site.editToken, "content-type": "application/json" },
  });
  const handler = route === "versions" ? upload : edit;
  return handler(request, { params: Promise.resolve({ slug: site.slug }) });
}

it.each(["versions", "edit"] as const)("directs numeric %s callers to the export header", async route => {
  const { site, version } = route === "versions" ? await folder() : await single("1");
  const response = route === "versions"
    ? await post(site, route, { mode: "folder", files: [{ path: "index.html", content: html("n") }] }, "4")
    : await post(site, route, { content: html("x") }, "2");
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    code: "expected_version_not_an_id", error: expect.stringContaining("x-artifact-version"),
  });
  await checkStored(site, version.id);
});

it.each(["abc", "ver", "ver_", "2", "0", "999"])("rejects edit precondition %s before saving", async value => {
  const { site, version } = await single("1");
  const response = await post(site, "edit", { content: html("x") }, value);
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe("expected_version_not_an_id");
  await checkStored(site, version.id);
});

it.each(["present", "omitted"])("accepts an edit with the current ID %s", async condition => {
  const { site, version } = await single("1");
  const response = await post(site, "edit", { content: html("2") }, condition === "present" ? version.id : undefined);
  expect(response.status).toBe(200);
  await checkStored(site, (await response.json()).versionId, version.id);
});

it("reports the winning version to an editor who submits an older base", async () => {
  const { site, version } = await single("1");
  const winner = committed(await editSite(site.slug, { content: html("theirs") }, actor));
  await checkStored(site, winner.version.id, version.id);
  const response = await post(site, "edit", { content: html("mine") }, version.id);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "version_conflict", currentVersionId: winner.version.id });
  await checkStored(site, winner.version.id, version.id);
});
