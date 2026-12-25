import { randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { GET as download } from "@/lib/application/download";
import { GET as identity } from "@/lib/application/identity";
import { GET as operation } from "@/lib/application/operation-status";
import { POST as publication } from "@/lib/application/publication";
import { GET as siteInfo } from "@/lib/application/site";
import { GET as sharing, PUT as share } from "@/lib/application/sharing";
import { POST as inline } from "@/lib/application/site-collection";
import { PUT as chunk } from "@/lib/application/upload-chunk";
import { POST as commit } from "@/lib/application/upload-commit";
import { PUT as file } from "@/lib/application/upload-file";
import { DELETE as cancel, GET as progress } from "@/lib/application/upload-status";
import { POST as open } from "@/lib/application/uploads";
import { rbacQuery } from "@/lib/db";
import { discardUploadSession } from "@/lib/upload-session";
import { getVersion } from "@/lib/db-sites";
import { dropExpiredPackageJobs, runNextPackageJob } from "@/lib/package-jobs";
import { failJob, takeJob } from "@/lib/packages/jobs";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { exportSiteZip } from "@/lib/sites";
import { ReslopeClient } from "../cli/src/client";
import { publishPath, updateFromPath } from "../cli/src/publish";
import { currentServer } from "./fixtures/current-server";
import { tarFixture } from "./tar-fixture";

const baseUrl = "http://localhost";
const cover = "<h1>Sea cliffs</h1>";
const params = <T>(input: T) => ({ params: Promise.resolve(input) });
type Profile = "current" | "previous" | "legacy";

afterEach(() => { vi.unstubAllEnvs(); });

async function endpoint(profile: Profile = "current") {
  const home = await mkdtemp(join(tmpdir(), "coast-"));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const token = randomUUID();
  const config = join(home, "client");
  vi.stubEnv("RESLOPE_CONFIG_DIR", config);
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
  __resetRateLimitForTests();

  const transfers: string[] = [];
  const requests: string[] = [];
  const faults = { interruptFile: 0, loseReply: false, loseRequest: false, gateway: false };
  let versionId = "";
  async function capabilities(request: Request) {
    const response = await identity(request);
    if (profile === "current") return response;
    const body = await response.json();
    for (const feature of ["archiveChunks", "archiveChunkBytes", "packagePaths", "asyncPackages"]) {
      delete body.uploadLimits[feature];
    }
    if (profile === "legacy") delete body.uploadLimits.packageUploads;
    return Response.json(body);
  }

  const route: typeof fetch = async (url, init) => {
    const request = new Request(url, init);
    const [, , , resource, id, action, ...rest] = new URL(request.url).pathname.split("/");
    requests.push(action || resource);
    switch (resource) {
      case "auth": return capabilities(request);
      case "operations": return operation(request, params({ key: decodeURIComponent(id) }));
      case "artifacts": {
        if (action === "sharing") return (request.method === "GET" ? sharing : share)(request, params({ slug: id }));
        if (request.method === "GET") return siteInfo(request, params({ slug: id }));
        const body = await request.arrayBuffer();
        if (faults.gateway) return new Response("proxy error", { status: 413 });
        return inline(new Request(request.url, { method: request.method, headers: request.headers, body }));
      }
      case "publications": {
        if (faults.loseRequest) throw new TypeError("publication request lost");
        const response = await publication(request);
        if (faults.loseReply) throw new TypeError("publication reply lost");
        return response;
      }
      case "uploads": break;
      default: throw new Error("Unexpected CLI request " + request.url);
    }
    if (!id) {
      if (profile === "previous" && /\.git|node_modules|\.hidden/.test(await request.clone().text())) {
        return Response.json({ error: "Unsupported package path" }, { status: 400 });
      }
      return open(request);
    }
    versionId = id;
    const context = params({ versionId });
    switch (action) {
      case "chunks":
        transfers.push("original");
        return chunk(request, context);
      case "files": {
        const relpath = rest.map(decodeURIComponent);
        transfers.push(relpath.join("/"));
        if (faults.interruptFile === transfers.length) throw new TypeError("file transfer interrupted");
        return file(request, params({ versionId, relpath }));
      }
      case "commit": {
        const response = await commit(request, context);
        if (!faults.loseReply) return response;
        faults.loseReply = false;
        throw new TypeError("commit reply lost");
      }
      default:
        if (request.method === "DELETE") return cancel(request, context);
        await runNextPackageJob();
        return progress(request, context);
    }
  };

  const client = () => new ReslopeClient({ fetch: currentServer(route), baseUrl, token, retries: 0 });
  const album = join(home, "album");
  async function add(path: string, data: string | Uint8Array) {
    const destination = join(album, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, data);
  }
  return {
    token, album, add, faults, requests, transfers, client, journal: join(config, "uploads"),
    get versionId() { return versionId; },
    async gallery(photos = 2, bytes = 1000) {
      await add("index.html", cover);
      for (let n = 0; n < photos; n++) await writeFile(join(album, "view-" + n + ".jpg"), Buffer.alloc(bytes, n));
    },
    async archive(name: string, bytes: Uint8Array) {
      const path = join(home, name);
      await writeFile(path, bytes);
      return publishPath(client(), path, { share: false });
    },
    publish: (options: { title?: string; operationKey?: string; visibility?: "team" } = {}) => publishPath(client(), album, { share: false, ...options }),
  };
}

describe("Continuing a transfer with a new CLI client", () => {
  async function interrupted() {
    const desk = await endpoint();
    vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "100");
    await desk.gallery();
    desk.faults.interruptFile = 2;
    await expect(desk.publish()).rejects.toThrow("file transfer interrupted");
    expect(desk.transfers[0]).toBe("index.html");
    return desk;
  }

  it("resumes an interrupted directory from receipts without storing credentials", async () => {
    const desk = await interrupted();
    const { site } = await desk.publish();
    expect(site.slug).toBeTruthy();
    expect(desk.transfers.filter(name => name === "index.html")).toHaveLength(1);
    expect(await rbacQuery("SELECT id FROM sites WHERE slug=$1", [site.slug])).toHaveLength(1);
    const records = await readdir(desk.journal);
    expect(records.length).toBeGreaterThan(0);
    for (const name of records) {
      const saved = await readFile(join(desk.journal, name), "utf8");
      expect(saved).not.toContain(desk.token);
      expect(saved).not.toMatch(/editToken|claimToken/);
    }
  });

  it("sends the cover again if another upload of the same length changed its digest", async () => {
    const desk = await interrupted();
    const { versionId } = desk;
    const body = "<h1>Red cliffs</h1>";
    expect(body.length).toBe(cover.length);
    const request = new Request(`${baseUrl}/api/v1/uploads/${versionId}/files/index.html`, {
      method: "PUT", headers: { authorization: "Bearer " + desk.token, origin: baseUrl }, body,
    });
    expect((await file(request, params({ versionId, relpath: ["index.html"] }))).status).toBe(200);
    await desk.publish();
    expect(desk.transfers.filter(name => name === "index.html")).toHaveLength(2);
  });

  it("checks the operation before replacing an expired uncommitted upload", async () => {
    const desk = await interrupted();
    const original = desk.versionId;
    await rbacQuery("UPDATE upload_sessions SET created_at=1 WHERE version_id=$1", [original]);
    const start = desk.requests.length;
    expect((await desk.publish()).site.slug).toBeTruthy();
    expect(desk.versionId).not.toBe(original);
    // Cleanup may run again after the expired upload has already been swept.
    expect(await discardUploadSession(original)).toBe(true);
    // Two before it looks at the upload, two after it is found gone, and one that finds the receipt of the expired opening.
    expect(desk.requests.slice(start).filter(route => route === "operations")).toHaveLength(5);
    expect(desk.transfers.filter(name => name === "index.html")).toHaveLength(2);
  });

  it("recovers a lost commit response without repeating the commit or any transfer", async () => {
    const desk = await endpoint();
    vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "100");
    await desk.gallery();
    desk.faults.loseReply = true;
    await expect(desk.publish()).rejects.toThrow("commit reply lost");
    const sent = [...desk.transfers];
    const resumeAt = desk.requests.length;
    const { site } = await desk.publish();
    expect(site.slug).toBeTruthy();
    expect(desk.transfers).toEqual(sent);
    expect(desk.requests.slice(resumeAt)).not.toContain("operations");
    expect(desk.requests.filter(route => route === "commit")).toHaveLength(1);
    expect(await rbacQuery("SELECT id FROM sites WHERE slug=$1", [site.slug])).toHaveLength(1);
  });

  it("retrieves the operation result even after the completed job expires", async () => {
    const desk = await endpoint();
    await desk.gallery();
    const options = { operationKey: "cliff-walk" };
    desk.faults.loseReply = true;
    await expect(desk.publish(options)).rejects.toThrow("commit reply lost");
    expect(await runNextPackageJob()).toBe(true);
    const [done] = await rbacQuery("SELECT result FROM package_jobs WHERE version_id=$1 AND state='completed'", [desk.versionId]);
    const sent = [...desk.transfers];
    await rbacQuery("DELETE FROM package_jobs WHERE version_id=$1", [desk.versionId]);
    expect((await desk.publish(options)).site.slug).toBe(JSON.parse(String(done.result)).slug);
    expect(desk.transfers).toEqual(sent);
  });

  it.each(["kept", "lost"])("publishes once after cancelling a failed package with its journal %s", async journal => {
    const desk = await endpoint(), options = { title: randomUUID(), operationKey: "coast-album" };
    await desk.gallery();
    desk.faults.loseReply = true;
    await expect(desk.publish(options)).rejects.toThrow("commit reply lost");
    const versionId = desk.versionId;
    const job = await takeJob(rbacQuery, versionId, randomUUID(), Date.now());
    await failJob(rbacQuery, job!, Object.assign(new Error("Folder refused"), { statusCode: 400 }), Date.now());
    if (journal === "lost") await rm(desk.journal, { recursive: true, force: true });
    await expect(desk.publish(options)).rejects.toThrow(journal === "lost" ? /still running/ : /Folder refused/);
    expect(desk.requests.filter(route => route === "commit")).toHaveLength(1);

    const request = new Request(baseUrl + "/api/v1/uploads/" + versionId, {
      method: "DELETE", headers: { authorization: "Bearer " + desk.token },
    });
    expect(await (await cancel(request, params({ versionId }))).json()).toEqual({ cancelled: true });
    const { site } = await desk.publish(options);
    expect(site.versionId).not.toBe(versionId);
    expect((await desk.publish(options)).site.slug).toBe(site.slug);
    expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [options.title])).toHaveLength(1);
  });

  it.each([["copied", "first"], ["copied", "second"], ["empty", "first"], ["empty", "second"]])(
    "publishes once after cancelling a failed package on two machines, the second journal %s, the %s one first", async (journal, starts) => {
      const desk = await endpoint(), options = { title: randomUUID(), operationKey: "coast-both" }, first = join(desk.journal, ".."), second = first + "-2";
      await desk.gallery();
      desk.faults.loseReply = true;
      await expect(desk.publish(options)).rejects.toThrow("commit reply lost");
      const job = await takeJob(rbacQuery, desk.versionId, randomUUID(), Date.now());
      await failJob(rbacQuery, job!, Object.assign(new Error("Folder refused"), { statusCode: 400 }), Date.now());
      if (journal === "copied") await cp(first, second, { recursive: true });
      expect(await desk.client().cancelUpload(desk.versionId)).toEqual({ cancelled: true });

      const as = (profile: string) => { vi.stubEnv("RESLOPE_CONFIG_DIR", profile); return desk.publish(options); };
      const { site } = await as(starts === "first" ? first : second);
      expect((await as(starts === "first" ? second : first)).site).toMatchObject({ slug: site.slug, versionId: site.versionId });
      expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [options.title])).toHaveLength(1);
    });

  it("publishes once from two machines with one key after the failed job of the first try has expired", async () => {
    const desk = await endpoint(), options = { title: randomUUID(), operationKey: "coast-expired" };
    await desk.gallery();
    desk.faults.loseReply = true;
    await expect(desk.publish(options)).rejects.toThrow("commit reply lost");
    desk.faults.loseReply = false;
    const first = desk.versionId, job = await takeJob(rbacQuery, first, randomUUID(), Date.now());
    await failJob(rbacQuery, job!, Object.assign(new Error("Folder refused"), { statusCode: 400 }), Date.now());
    await rbacQuery("UPDATE package_jobs SET expires_at=1 WHERE version_id=$1", [first]);
    await rbacQuery("UPDATE upload_sessions SET created_at=1 WHERE version_id=$1", [first]);
    await dropExpiredPackageJobs();
    const { site } = await desk.publish(options);
    expect(site.versionId).not.toBe(first);
    await rm(desk.journal, { recursive: true });
    // The second machine learns from its first try that the upload is gone.
    await expect(desk.publish(options)).rejects.toThrow();
    expect((await desk.publish(options)).site).toMatchObject({ slug: site.slug, versionId: site.versionId });
    expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [options.title])).toHaveLength(1);
  });

  it.each(["cancelled", "expired"])("publishes once with the access asked for after its upload was %s", async end => {
    const desk = await endpoint();
    await desk.gallery();
    const options = { operationKey: "harbour-" + end, visibility: "team" } as const;
    desk.faults.loseRequest = true;
    await expect(desk.publish(options)).rejects.toThrow("publication request lost");
    desk.faults.loseRequest = false;
    const original = desk.versionId;
    if (end === "cancelled") expect(await discardUploadSession(original)).toBe(true);
    else await rbacQuery("UPDATE upload_sessions SET created_at=1 WHERE version_id=$1", [original]);
    const { site } = await desk.publish(options);
    expect(site).toMatchObject({ access: "team" });
    expect(site.versionId).not.toBe(original);
    expect((await desk.publish(options)).site).toMatchObject({ slug: site.slug, versionId: site.versionId, access: "team" });
    expect(desk.transfers.filter(name => name === "index.html")).toHaveLength(2);
  });

  it.each([["who opens the replacement", undefined], ["who opens the replacement", "team"], ["who comes second", undefined], ["who comes second", "team"]] as const)(
    "publishes once after a cancellation when two machines share the key, finished by the one %s, access %s", async (finisher, visibility) => {
      const desk = await endpoint(), options = { title: randomUUID(), operationKey: "harbour-both", visibility }, first = join(desk.journal, ".."), second = first + "-2";
      await desk.gallery();
      if (visibility) desk.faults.loseRequest = true;
      else desk.faults.interruptFile = 3;
      await expect(desk.publish(options)).rejects.toThrow(/request lost|transfer interrupted/);
      desk.faults.loseRequest = false;
      const original = desk.versionId;
      await cp(first, second, { recursive: true });
      expect(await desk.client().cancelUpload(original)).toEqual({ cancelled: true });

      const as = (profile: string) => { vi.stubEnv("RESLOPE_CONFIG_DIR", profile); return desk.publish(options); };
      desk.faults.interruptFile = desk.transfers.length + 2;
      await expect(as(first)).rejects.toThrow("file transfer interrupted");
      desk.faults.interruptFile = 0;
      const order = finisher === "who comes second" ? [second, first] : [first, second];
      const { site } = await as(order[0]);
      expect(site.versionId).not.toBe(original);
      // With access, the second machine repeats its own submission first. The server cannot tell it from another publication with this key.
      if (visibility && finisher === "who opens the replacement") await expect(as(order[1])).rejects.toMatchObject({ code: "idempotency_conflict" });
      else expect((await as(order[1])).site).toMatchObject({ slug: site.slug, versionId: site.versionId });
      expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [options.title])).toHaveLength(1);
    });

  it("does not report what another machine published with the same key and other options", async () => {
    const desk = await endpoint(), shared = { operationKey: "harbour-other", visibility: "team" } as const, mine = { ...shared, title: randomUUID() }, first = join(desk.journal, "..");
    await desk.gallery();
    desk.faults.loseRequest = true;
    await expect(desk.publish(mine)).rejects.toThrow("publication request lost");
    desk.faults.loseRequest = false;
    expect(await desk.client().cancelUpload(desk.versionId)).toEqual({ cancelled: true });
    vi.stubEnv("RESLOPE_CONFIG_DIR", first + "-other");
    await desk.publish({ ...shared, title: randomUUID() });
    vi.stubEnv("RESLOPE_CONFIG_DIR", first);
    await expect(desk.publish(mine)).rejects.toMatchObject({ code: "idempotency_conflict" });
    expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [mine.title])).toHaveLength(0);
  });

  it("gets the answer to a publication with access after its upload has expired", async () => {
    const desk = await endpoint();
    await desk.gallery();
    const options = { operationKey: "harbour-reply", visibility: "team" } as const;
    desk.faults.loseReply = true;
    await expect(desk.publish(options)).rejects.toThrow("publication reply lost");
    desk.faults.loseReply = false;
    expect(await runNextPackageJob()).toBe(true);
    await rbacQuery("DELETE FROM package_jobs WHERE version_id=$1", [desk.versionId]);
    const sent = [...desk.transfers];
    const { site } = await desk.publish(options);
    expect(site).toMatchObject({ versionId: desk.versionId, access: "team" });
    // The server repeats the access it saved then. What counts is the access now.
    await desk.client().setVisibility(site.slug, "unlisted");
    expect((await desk.publish(options)).site).toMatchObject({ versionId: site.versionId, access: "unlisted", unconfirmed: [expect.stringContaining("is unlisted now, not team")] });
    expect((await desk.client().getVisibility(site.slug)).access).toBe("unlisted");
    expect(desk.transfers).toEqual(sent);
  });

  it.each([["a folder", "current", "team"], ["a folder", "current", undefined], ["files", "legacy", "team"], ["files", "legacy", undefined]] as const)(
    "finds on another machine what the first one published: %s, %s server, access %s", async (_, profile, visibility) => {
      const desk = await endpoint(profile);
      vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "100");
      await desk.gallery();
      const options = { operationKey: ["pier", profile, visibility].join("-"), visibility };
      desk.faults.loseReply = true;
      await expect(desk.publish(options)).rejects.toThrow("reply lost");
      desk.faults.loseReply = false;
      await runNextPackageJob();
      await rbacQuery("DELETE FROM package_jobs WHERE version_id=$1", [desk.versionId]);
      const original = desk.versionId;
      await rm(desk.journal, { recursive: true });
      for (const _ of [1, 2, 3]) expect((await desk.publish(options)).site).toMatchObject({ versionId: original, ...visibility && { access: visibility } });
      expect(await rbacQuery("SELECT id FROM versions WHERE site_id=(SELECT site_id FROM versions WHERE id=$1)", [original])).toHaveLength(1);
      expect(desk.versionId).toBe(original);
    });

  it("reuses an explicit operation key while the files stay the same", async () => {
    const desk = await endpoint();
    await desk.gallery();
    const options = { operationKey: "spring-album" };
    const first = await desk.publish(options);
    expect((await desk.publish(options)).site.slug).toBe(first.site.slug);
  });

  it("refuses an explicit operation key after the local cover changes", async () => {
    const desk = await endpoint();
    await desk.gallery();
    const options = { operationKey: "autumn-album" };
    const first = await desk.publish(options);
    expect((await desk.publish(options)).site.slug).toBe(first.site.slug);
    await desk.add("index.html", "<h1>Low tide</h1>");
    await expect(desk.publish(options)).rejects.toThrow(/different files or parameters/);
  });

  it("refuses to trust a cached result after the artifact is deleted", async () => {
    const desk = await endpoint();
    await desk.gallery();
    const { site } = await desk.publish();
    await rbacQuery("UPDATE sites SET deleted_at=$1 WHERE slug=$2", [Date.now(), site.slug]);
    await expect(desk.publish()).rejects.toThrow(/no longer available.*--operation-key/);
  });
});

describe("Choosing a route from the server's capabilities", () => {
  it("transfers 108 photos and the cover individually with rate limits enabled", async () => {
    const desk = await endpoint();
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "10");
    await desk.gallery(108, 265_000);
    const outcome = await desk.publish();
    expect(outcome.route).toBe("chunked");
    expect(desk.transfers).toHaveLength(109);
    const version = (await getVersion(outcome.site.versionId!))!;
    expect(version.fileCount).toBe(109);
    expect(version.byteSize).toBeGreaterThan(27_000_000);
  });

  it("accepts 2002 files when the deployment advertises room for 2100", async () => {
    const desk = await endpoint();
    vi.stubEnv("RESLOPE_MAX_FILES", "2100");
    vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "10000000");
    const advertised = await identity(new Request(baseUrl + "/api/v1/auth/me"));
    expect((await advertised.json()).uploadLimits.maxFiles).toBe(2100);
    await desk.gallery(2001, 1);
    const { site } = await desk.publish();
    expect(site.slug).toBeTruthy();
    expect(desk.transfers).toHaveLength(2002);
    expect((await getVersion(site.versionId!))?.fileCount).toBe(2002);
  }, 180_000);

  it("accepts an image-only directory without a start page", async () => {
    const desk = await endpoint();
    await desk.add("sunset.jpg", "x");
    expect((await desk.publish()).site.slug).toBeTruthy();
    expect(desk.transfers).toEqual(["sunset.jpg"]);
  });

  it("switches to individual files after an application 413 that guarantees no effect", async () => {
    const desk = await endpoint("legacy");
    vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", "500");
    await desk.gallery();
    expect((await desk.publish()).route).toBe("chunked");
    expect(desk.requests).toContain("artifacts");
    expect(desk.transfers).toHaveLength(3);
  });

  it("refuses to switch on a gateway 413 with an unknown outcome", async () => {
    const desk = await endpoint("legacy");
    vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", "500");
    await desk.gallery();
    await desk.publish();
    const before = [...desk.transfers];
    desk.faults.gateway = true;
    await expect(desk.publish({ title: "Evening light" })).rejects.toMatchObject({ status: 413 });
    expect(desk.transfers).toEqual(before);
  });

  it("includes repository settings and nested dependencies when package paths are supported", async () => {
    const desk = await endpoint();
    await desk.gallery(0);
    await desk.add(".git/config", "gallery settings");
    await desk.add("node_modules/theme/main.css", "body{color:blue}");
    const { site } = await desk.publish();
    const paths = [".git/config", "node_modules/theme/main.css"];
    expect(desk.transfers).toEqual(expect.arrayContaining(paths));
    const archive = unzipSync((await exportSiteZip(site.slug))!.bytes);
    expect(Buffer.from(archive[paths[0]]).toString()).toBe("gallery settings");
    expect(Buffer.from(archive[paths[1]]).toString()).toBe("body{color:blue}");
  });

  it("omits unsupported files when publishing and updating on a previous package server", async () => {
    const desk = await endpoint("previous");
    await desk.gallery(0);
    for (const name of [".git/config", "node_modules/colour.js", ".hidden"]) await desk.add(name, "local");
    const { site } = await desk.publish();
    expect(desk.transfers).toEqual(["index.html"]);
    await updateFromPath(desk.client(), site.slug, desk.album);
    expect(desk.transfers).toEqual(["index.html", "index.html"]);
  });
});

describe.skipIf(process.env.ARCHIVE_INTEGRATION !== "1")("Sending a complete archive", () => {
  async function downloaded(slug: string, token: string) {
    const request = new Request(baseUrl + "/api/v1/artifacts/" + slug + "/download", {
      headers: { authorization: "Bearer " + token },
    });
    const response = await download(request, params({ slug }));
    expect(response.status).toBe(200);
    return response;
  }

  async function sendLargeZip() {
    const desk = await endpoint();
    vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "100");
    const zip = zipSync({ "index.html": Buffer.from(cover), "cliffs.jpg": Buffer.alloc(5000) }, { level: 0 });
    const { site, route } = await desk.archive("beach.zip", zip);
    expect(route).toBe("chunked");
    expect(desk.transfers).toEqual(["original"]);
    return { desk, site, zip };
  }

  it("sends an uncompressed ZIP unchanged even when it exceeds the inline limit", async () => {
    const { desk, site, zip } = await sendLargeZip();
    const response = await downloaded(site.slug, desk.token);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(zip);
  });

  it("sends the original ZIP as one file when archive chunks are unavailable", async () => {
    const desk = await endpoint("previous");
    const zip = zipSync({ "index.html": Buffer.from(cover) });
    const { site } = await desk.archive("island.zip", zip);
    expect(desk.requests).toContain("files");
    expect(desk.requests).not.toContain("chunks");
    expect(desk.transfers).toEqual(["original"]);
    const response = await downloaded(site.slug, desk.token);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(zip);
  });

  it("rejects a second archive with a parent path after a successful publication", async () => {
    const { desk } = await sendLargeZip();
    const zip = zipSync({ "../outside.html": Buffer.from("outside") });
    await expect(desk.archive("outside.zip", zip)).rejects.toThrow(/unsafe|unsupported|escape/i);
    expect(desk.transfers).toEqual(["original", "original"]);
  });

  it.each(["tar", "tar.gz", "tgz"])("returns the original bytes and media type for %s", async ext => {
    const desk = await endpoint();
    const bytes = tarFixture([{ name: ".lock" }, { name: "index.html", content: cover }], ext !== "tar");
    const { site, route } = await desk.archive("dunes." + ext, bytes);
    expect(route).toBe("chunked");
    expect(desk.transfers).toEqual(["original"]);
    const response = await downloaded(site.slug, desk.token);
    expect(response.headers.get("content-type")).toBe(ext === "tar" ? "application/x-tar" : "application/gzip");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  });
});
