import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as start } from "@/lib/application/uploads";
import { PUT } from "@/lib/application/upload-file";
import { POST as finish } from "@/lib/application/upload-commit";
import { listAudit } from "@/lib/db-sites";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { previousNames } from "@/lib/sign-in/cookies";
import { createSite, getSiteView, listVersions } from "@/lib/sites";
import { getCleanup, getStorage, getUploads } from "@/lib/storage";
import { getUploadSession, resetUploadSessionsForTests } from "@/lib/upload-session";
import { isolatePostgres } from "./fixtures/isolated-postgres";

isolatePostgres();
beforeEach(() => __resetRateLimitForTests());
afterEach(async () => {
  await drainAfterResponseWork();
  await resetUploadSessionsForTests();
  vi.unstubAllEnvs();
});

const origin = "http://localhost";
const root = origin + "/api/v1/uploads";
const index = "index.html";
const encode = (text: string) => new TextEncoder().encode(text);
const pdf = (label: string) => encode("%PDF-1.7 " + label + " " + "x".repeat(2048));
const page = "<title>Route</title><body>New stop</body>";
type HeadersForStep = Record<string, string>;
type Ticket = { id: string; issued: string };

function post(url: string, headers: HeadersForStep, data: object) {
  return new Request(url, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data),
  });
}

async function begin(input: { title: string } | { slug: string }, headers: HeadersForStep): Promise<Ticket> {
  const response = await start(post(root, headers, input));
  expect(response.status).toBe(201);
  const { versionId } = await response.json();
  expect(versionId).toBeTruthy();
  return { id: versionId, issued: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function put(id: string, path: string, data: Uint8Array<ArrayBuffer>, headers: HeadersForStep, status = 200) {
  const request = new Request(`${root}/${id}/files/${path}`, {
    method: "PUT", body: data,
    headers: { "content-type": "application/octet-stream", "content-length": String(data.byteLength), ...headers },
  });
  const response = await PUT(request, { params: Promise.resolve({ versionId: id, relpath: path.split("/") }) });
  expect(response.status).toBe(status);
  if (status === 200) expect(await response.json()).toMatchObject({ bytes: data.byteLength, relpath: path });
}

async function commit(id: string, headers: HeadersForStep, failure?: RegExp) {
  const response = await finish(post(`${root}/${id}/commit`, headers, {}), { params: Promise.resolve({ versionId: id }) });
  expect(response.status).toBe(failure ? 400 : 201);
  const reply = await response.json();
  if (failure) expect(reply.error).toMatch(failure);
  else expect(reply.versionId).toBe(id);
  return reply;
}

async function fresh(title: string) {
  const { id, issued } = await begin({ title }, { origin });
  expect(issued).toMatch(/=/);
  return { id, headers: { origin, cookie: issued } };
}

async function checkDocument(slug: string, id: string, name: string, original: Uint8Array) {
  const view = await getSiteView(slug);
  expect(view).toMatchObject({ site: { kind: "document" }, version: { id, entry: index } });
  const storage = getStorage(), site = view!.site.id;
  const files = await storage.list(site, id);
  expect(files).toHaveLength(2);
  expect(files).toEqual(expect.arrayContaining([index, name]));
  expect(new Uint8Array(await storage.read(site, id, name))).toEqual(original);
  const wrapper = new TextDecoder().decode(await storage.read(site, id, index));
  expect(wrapper).toContain(name);
  return wrapper;
}

describe("Publishing with an anonymous upload cookie", () => {
  it("publishes the entry and a three MiB video at a nested path", async () => {
    const { id, headers } = await fresh("车站介绍");
    const html = encode('<!doctype html><title>Visit</title><video src="media/clip.bin"></video>');
    const clip = new Uint8Array(3 * 1024 * 1024).fill(9);
    await put(id, index, html, headers);
    await put(id, "media/clip.bin", clip, headers);
    const site = await commit(id, headers);
    expect(site.slug).toBeTruthy();
    expect(site.editToken).toBeTruthy();
    expect(site).toMatchObject({ kind: "folder", url: "/s/" + site.slug });
    expect((await getSiteView(site.slug))?.version.entry).toBe(index);
    expect((await listVersions(site.slug))?.[0]).toMatchObject({ fileCount: 2, byteSize: html.byteLength + clip.byteLength });
    expect(await getUploadSession(id)).toBeNull();
  });

  it("hides a pending upload from a second browser but leaves it open for its owner", async () => {
    const owner = await fresh("Morning"), other = await fresh("Afternoon");
    expect(owner.headers.cookie).not.toBe(other.headers.cookie);
    const bytes = new Uint8Array(16);
    await put(owner.id, index, bytes, other.headers, 404);
    await put(owner.id, index, bytes, owner.headers);
  });

  it("creates a viewer in place and uses the PDF basename for a blank title", async () => {
    const { id, headers } = await fresh("");
    const original = encode("%PDF-1.7 " + "x".repeat(4096));
    await put(id, "车站导览.pdf", original, headers);
    const result = await commit(id, headers);
    expect(result).toMatchObject({ title: "车站导览", kind: "document" });
    await checkDocument(result.slug, id, "车站导览.pdf", original);
  });

  it("refuses an empty session", async () => {
    const { id, headers } = await fresh("Blank");
    await commit(id, headers, /No files have been uploaded/);
  });

  it.each([
    ["media/only.bin", new Uint8Array(1024), /HTML|entry/],
    ["routes.pptx", Uint8Array.of(80, 75, 3, 4, ...new Uint8Array(64)), /single PDF document only|convert to PDF/],
  ] as const)("explains why %s cannot stand alone and discards its session", async (path, bytes, reason) => {
    const { id, headers } = await fresh("附件");
    await put(id, path, bytes, headers);
    await commit(id, headers, reason);
    expect(await getUploadSession(id)).toBeNull();
  });

  it("rechecks the stored total when simultaneous writes escaped the running count", async () => {
    vi.stubEnv("RESLOPE_MAX_BYTES", "4096");
    const { id, headers } = await fresh("Large timetable");
    const session = (await getUploadSession(id))!;
    const paths = ["east.bin", "west.bin"];
    for (const path of paths) {
      const input = new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(new Uint8Array(3000));
        controller.close();
      } });
      await getUploads().writeStreamToVersion(session.siteId, id, path, input);
    }
    await put(id, index, encode("<title>Hours</title>"), headers);
    await commit(id, headers, /over the limit/);
    expect(await getUploadSession(id)).toBeNull();
    for (const path of paths) expect(await getStorage().sizeOf(session.siteId, id, path)).toBeNull();
  });

  it("declines to publish a PDF removed from storage after PUT", async () => {
    const { id, headers } = await fresh("");
    await put(id, "missing.pdf", pdf("lost"), headers);
    const session = (await getUploadSession(id))!;
    await getCleanup().removeVersion(session.siteId, id);
    await commit(id, headers, /not in storage/);
    expect(await getUploadSession(id)).toBeNull();
  });
});

describe("Requests from a previous CLI", () => {
  const old = previousNames(false).anonymous + "=anon_pending";
  const saved = { origin, cookie: old };
  const content = encode("<h1>Ticket</h1>");

  it("gives a conflicting current cookie precedence", async () => {
    const { id } = await begin({ title: "Saved trip" }, saved);
    await put(id, index, content, { origin, cookie: old + "; reslope_anon=other" }, 404);
  });

  it("allows the saved cookie through all three steps after refusing the conflicting cookie", async () => {
    const { id, issued } = await begin({ title: "Saved trip" }, saved);
    expect(issued).toBe("reslope_anon=anon_pending");
    await put(id, index, content, { origin, cookie: old + "; reslope_anon=other" }, 404);
    await put(id, index, content, saved);
    await commit(id, saved);
  });
});

describe("Replacing an existing publication", () => {
  async function replace(document: boolean, path: string, bytes: Uint8Array<ArrayBuffer>, reason?: RegExp) {
    const anonOwnerId = document ? "anon_train_document" : "anon_train_page";
    const initial = await createSite(document
      ? { mode: "file", filename: "地图初版.pdf", bytes: pdf("first") }
      : { mode: "paste", html: "<title>Map</title><body>First draft</body>" }, { anonOwnerId });
    const { site } = initial;
    if (document) expect(site.kind).toBe("document");
    // Replacement POSTs use the edit token without Origin. Only the PUT carries both.
    const auth = { cookie: "reslope_anon=" + anonOwnerId, "x-edit-token": site.editToken };
    const { id } = await begin({ slug: site.slug }, auth);
    await put(id, path, bytes, { origin, ...auth });
    const result = await commit(id, auth, reason);
    const view = await getSiteView(site.slug);
    expect(view?.version.id).toBe(reason ? initial.version.id : id);
    if (reason) expect(await getUploadSession(id)).toBeNull();
    else expect((await listAudit(site.id)).find(event => event.versionId === id)?.action).toBe("edit");
    return { id, site, result };
  }

  it("publishes a new PDF on the same slug and audits its version", async () => {
    const next = pdf("second"), name = "地图二版.pdf";
    const { id, site, result } = await replace(true, name, next);
    expect(result).toMatchObject({ slug: site.slug, kind: "document" });
    expect(await checkDocument(site.slug, id, name, next)).not.toContain("地图初版.pdf");
  });

  it("records an edit against the new current HTML revision", async () => {
    await replace(false, index, encode(page));
  });

  it("rejects HTML for a document", async () => {
    await replace(true, index, encode("<title>Schedule</title>"), /must still be a single PDF/);
  });

  it("rejects PDF for an HTML site", async () => {
    await replace(false, "报表.pdf", pdf("wrong"), /cannot be replaced with a document/);
  });
});
