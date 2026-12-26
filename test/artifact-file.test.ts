import { afterEach, describe, expect, it, vi } from "vitest";
import { unzipSync } from "fflate";
import { PACKAGE_ENTRY } from "@reslope/contracts/package-contract";
import { MAX_ARTIFACT_FILE_BYTES } from "@reslope/contracts/artifact-file";
import { runtimePublish } from "@/lib/application/artifact-data";
import { POST as saveEdit } from "@/lib/application/edit";
import { status as connectorStatus } from "@/lib/application/site-connectors";
import { POST as replace } from "@/lib/application/versions";
import { closeDbForTests, rbacQuery as sql } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite, getVersion, listVersions } from "@/lib/db-sites";
import { setMainLink } from "@/lib/main-link";
import { createId } from "@/lib/metadata-model";
import { preparePackage } from "@/lib/package-processing";
import { servePreviewFile } from "@/lib/preview";
import { mintSession } from "@/lib/session";
import { commitUploadedVersion, createSite, exportSiteZip, forkSite, rollbackTo } from "@/lib/sites";
import { getPublisher } from "@/lib/storage";
import type { Site } from "@/lib/types";
import { createUploadSession, recordUploadedFile } from "@/lib/upload-session";
import { framePage } from "@/lib/viewing/page";
import { exists, folderFiles, makeZip, testAudit, versionFilePath } from "./helpers";

const origin = "http://localhost";
const page = "<title>Page title</title><h1>Board</h1>";
const capabilities = { db: { rules: [{ path: "votes", write: "admin" as const }] } };
const about = { name: "Team board", icon: "img/icon.svg", capabilities, hosts: ["api.example.com"] };
const tree = (file: unknown, more: Record<string, string> = {}) => ({
  "index.html": page, "img/icon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
  "reslope.json": typeof file === "string" ? file : JSON.stringify(file), ...more,
});

afterEach(async () => { vi.unstubAllEnvs(); await closeDbForTests(); });

async function person() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("p"), email: `${createId("p")}@team.example`, emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { id: user.id, request: (body?: object | FormData, query = "") => new Request(origin + "/" + query, {
    method: body ? "POST" : "GET",
    headers: { cookie: cookie.split(";")[0], origin, ...(body && !(body instanceof FormData) && { "content-type": "application/json" }) },
    ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }),
  }) };
}
type Person = Awaited<ReturnType<typeof person>>;
const route = ({ slug }: Site) => ({ params: Promise.resolve({ slug }) });
const current = async (site: Site) => (await getVersion((await getSite(site.id))!.currentVersionId))!;

async function board(file: unknown = about, input: object = {}) {
  const owner = await person();
  const { site, version } = await createSite({ mode: "folder", files: folderFiles(tree(file)), ...input }, { ownerId: owner.id });
  return { owner, site, version };
}
async function edit(who: Person, site: Site, body: object) {
  const answer = await saveEdit(who.request(body, `?expected_version=${(await current(site)).id}`), route(site));
  return [answer.status, await answer.json()] as const;
}
const write = (file: unknown) => ({ path: "reslope.json", content: typeof file === "string" ? file : JSON.stringify(file) });

/** What the web uploader and the CLI do with a folder or an archive. */
async function upload(files: Record<string, string>, session: { title?: string; name?: string } = {}) {
  const opened = await createUploadSession({ ownerKey: "a:board", title: session.title, packageOptions: { source: "folder", name: session.name } });
  for (const { relpath, bytes } of folderFiles(files)) {
    await getPublisher().writeFileToVersion(opened.siteId, opened.versionId, relpath, bytes);
    await recordUploadedFile(opened, relpath, bytes.length);
  }
  return commitUploadedVersion(new Request(origin + "/api/v1/uploads"), {
    entry: PACKAGE_ENTRY, session: opened, title: session.title, packageMeta: await preparePackage(opened), ctx: testAudit(),
  });
}

describe("a new artifact", () => {
  it("takes its name and capabilities from the file, and so does a copy made from its download", async () => {
    const { site, version } = await board();
    expect(site.title).toBe("Team board");
    expect(version.capabilities).toEqual(capabilities);
    const { bytes } = (await exportSiteZip(site.slug))!;
    const copy = await createSite({ mode: "zip", bytes });
    expect(copy.site.title).toBe("Team board");
    expect(copy.version.capabilities).toEqual(capabilities);
    const files = Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, data]) => [path, Buffer.from(data).toString()]));
    expect(await upload(files)).toMatchObject({ title: "Team board", capabilities });
  });

  it("prefers a title somebody typed over the file, and the file over the name of the folder", async () => {
    expect((await board(about, { title: "Typed" })).site.title).toBe("Typed");
    expect((await upload(tree(about), { title: "dist", name: "dist" })).title).toBe("Team board");
    expect((await upload(tree(about), { title: "Typed", name: "dist" })).title).toBe("Typed");
    expect((await upload({ "index.html": page }, { title: "dist", name: "dist" })).title).toBe("dist");
    expect((await board({})).site.title).toBe("Page title");
  });

  it("ignores fields it does not know", async () => {
    expect((await board({ ...about, $schema: "x", later: { a: 1 } })).version.capabilities).toEqual(capabilities);
  });

  it.each([
    ["{", "reslope.json: the file is not valid JSON"],
    ["[]", "reslope.json: Invalid input"],
    [{ icon: "img/missing.png" }, "reslope.json: icon: img/missing.png is not in the artifact"],
    [{ icon: "../icon.png" }, /path/i],
    [{ icon: "index.html" }, "reslope.json: icon: Expected the path of a PNG"],
    [{ hosts: ["https://api.example.com"] }, "reslope.json: hosts.0: Expected a host name"],
    [{ name: " " }, "reslope.json: name: "],
    [{ capabilities: { db: { rules: [{ path: "votes", write: "everyone" }] } } }, "reslope.json: capabilities.db.rules.0.write: "],
    [{ later: "x".repeat(MAX_ARTIFACT_FILE_BYTES) }, "reslope.json: the file is larger than 64 KB"],
  ])("is refused with %j in the file", async (file, message) => {
    const before = await sql("SELECT id FROM sites");
    await expect(board(file)).rejects.toThrow(message);
    expect(await sql("SELECT id FROM sites")).toHaveLength(before.length);
  });
});

describe("the file and the request", () => {
  it("must agree on capabilities", async () => {
    expect((await board(about, { capabilities: structuredClone(capabilities) })).version.capabilities).toEqual(capabilities);
    await expect(board(about, { capabilities: {} })).rejects.toThrow("declares other capabilities than this request");
    expect((await board({ name: "Only a name" }, { capabilities })).version.capabilities).toEqual(capabilities);

    const { owner, site } = await board();
    const [status, answer] = await edit(owner, site, { capabilities: { user: {} } });
    expect([status, answer.error]).toEqual([400, expect.stringContaining("Change them in the file")]);
    const versions = await listVersions(site.id);
    expect(versions).toHaveLength(1);
  });

  it("removes the stored files of a refused version", async () => {
    const { owner, site } = await board();
    const write = vi.spyOn(getPublisher(), "copyVersionTree");
    expect((await edit(owner, site, { capabilities: {} }))[0]).toBe(400);
    const [, , refused] = write.mock.calls[0];
    write.mockRestore();
    expect(await exists(versionFilePath(site.id, refused, "index.html"))).toBe(false);
  });
});

describe("a later version", () => {
  it("follows the file through edits, replacements, a rollback and a copy", async () => {
    const { owner, site, version } = await board();
    expect((await edit(owner, site, { path: "index.html", content: "<h1>Text</h1>" }))[0]).toBe(200);
    expect((await current(site)).capabilities).toEqual(capabilities);

    const [status, saved] = await edit(owner, site, write({ ...about, name: "Renamed", capabilities: { user: {} } }));
    expect([status, saved.capabilities, saved.title]).toEqual([200, { user: {} }, "Team board"]);
    expect((await edit(owner, site, write("{")))[0]).toBe(400);

    // Without a declaration in the file, the last one stays, as with a request that leaves it out.
    const form = new FormData();
    form.set("mode", "zip");
    form.set("file", new File([Buffer.from(makeZip({ "index.html": page }))], "site.zip"));
    expect((await replace(owner.request(form), route(site))).status).toBe(200);
    expect((await current(site)).capabilities).toEqual({ user: {} });

    expect((await rollbackTo(site.slug, version.id, testAudit()))!.version.capabilities).toEqual(capabilities);
    expect((await forkSite(site.slug, { ownerId: owner.id }))!.version.capabilities).toEqual(capabilities);
  });

  it("lets a viewer change the text but not the capabilities in the file", async () => {
    const { owner, site } = await board();
    await setMainLink(sql, site, { audience: "login", comments: true }, { source: "manual", sourceId: null }, { userId: owner.id });
    const viewer = await person();
    expect((await edit(viewer, site, { path: "index.html", content: "<h1>By a viewer</h1>" }))[0]).toBe(200);
    expect((await edit(viewer, site, write({ ...about, hosts: [] })))[0]).toBe(200);
    expect((await edit(viewer, site, write({ ...about, capabilities: {} })))[0]).toBe(403);
    expect((await current(site)).capabilities).toEqual(capabilities);
    expect((await edit(owner, site, write({ ...about, capabilities: {} })))[0]).toBe(200);
  });

  it("does not let a page give itself capabilities", async () => {
    const { owner, site } = await board({ capabilities: { self: {} } });
    const save = async (files: object[]) => {
      const { id } = await current(site), body = owner.request(files, `?version_id=${id}`);
      body.headers.set("sec-fetch-site", "same-origin");
      return (await runtimePublish(body, route(site))).status;
    };
    expect(await save([{ path: "index.html", content: "<h1>Saved</h1>" }])).toBe(200);
    expect(await save([write({ capabilities: { self: {}, db: {} } })])).toBe(400);
    expect((await current(site)).capabilities).toEqual({ self: {} });
  });

  it("stores a page that publishes the HTML it was served without what the server added", async () => {
    const { owner, site } = await board({ capabilities: { self: {} } });
    const save = async (input: unknown) => {
      const { id } = await current(site), body = owner.request(input as object, `?version_id=${id}`);
      body.headers.set("sec-fetch-site", "same-origin");
      expect((await runtimePublish(body, route(site))).status).toBe(200);
      return getPublisher().read(site.id, (await current(site)).id, "index.html").then(bytes => Buffer.from(bytes).toString());
    };
    const served = async () => String((await servePreviewFile(site.slug, undefined)).body), first = await served();
    expect(first).toContain("data-artifact-bootstrap");
    const stored = await save(first);
    expect(stored).toContain("<h1>Board</h1>");
    expect(stored).not.toMatch(/data-artifact|<base/);
    expect(await save([{ path: "index.html", content: await served() }])).toBe(stored);
    expect(await served()).toBe(framePage(stored, { root: `/api/preview/${site.slug}/`, mount: "", path: "index.html", reader: "*" }));
  });
});

it("leaves the approval of a connector with the owner", async () => {
  const connectors = { status: { type: "http", host: "status.example.com", every: "1h", requests: { now: { get: "/now", keep: ["uptime"], into: "live/status" } } } };
  const { owner, site } = await board({ capabilities: { db: {}, connectors } });
  const answer = await (await connectorStatus(owner.request(), site.slug)).json();
  expect(JSON.stringify(answer)).toContain('"state":"needs_key"');
  expect(await sql("SELECT name FROM site_connectors WHERE site_id=$1 AND approved_hash IS NOT NULL", [site.id])).toEqual([]);
});
