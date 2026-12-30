import { EventEmitter } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/lib/application/preview-file";
import { GET as views } from "@/lib/application/site-views";
import { applyDocumentConversion, gotenberg } from "@/lib/convert";
import { sha256hex } from "@/lib/crypto";
import { closeDbForTests } from "@/lib/db";
import { createShare, recordSiteOpen } from "@/lib/db-shares";
import { openFeed } from "@/lib/live/feed";
import { closeSiteEventsForTests, siteVersionListenerReady, subscribeSiteData, subscribeSiteVersion } from "@/lib/site-events";
import { commitUploadedVersion, createSite } from "@/lib/sites";
import { getUploads } from "@/lib/storage";
import { normalizeUpload } from "@/lib/upload";
import { createUploadSession } from "@/lib/upload-session";
import { testAudit, u8 } from "./helpers";

const listeners = vi.hoisted(() => [] as (EventEmitter & { queries: string[] })[]);
vi.mock("pg", async original => {
  const real = await original<typeof import("pg")>(), { EventEmitter } = await import("node:events");
  class Client extends EventEmitter {
    queries: string[] = [];
    constructor() { super(); listeners.push(this); }
    connect = async () => {};
    end = async () => {};
    query = async (sql: string) => { this.queries.push(sql); };
  }
  return { ...real, default: { ...real.default, Client } };
});

const origin = "https://view.example";
beforeEach(() => { vi.stubEnv("RESLOPE_PUBLIC_URL", origin); vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public"); });
afterEach(async () => { await closeSiteEventsForTests(); listeners.length = 0; await closeDbForTests(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const deck = () => normalizeUpload({ mode: "file", filename: "deck.pptx", bytes: u8("PK\x03\x04 slides") });
const page = (files: { bytes: Uint8Array }[]) => Buffer.from(files[0].bytes).toString("utf8");

async function convertWith(reply: RequestListener, timeoutMs = 5_000) {
  const server = createServer(reply);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("RESLOPE_CONVERT_TIMEOUT_MS", String(timeoutMs));
  try {
    const { files } = await applyDocumentConversion(deck(), gotenberg(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    return { paths: files.map(file => file.relpath), page: page(files) };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

it.each([["nothing", ""], ["a sign-in page", "<!doctype html><title>Sign in</title>"]])("offers the original when the converter answers with %s instead of a PDF", async (_, body) => {
  const result = await convertWith((_request, response) => { response.end(body); });
  expect(result.paths).toEqual(["index.html", "original/deck.pptx"]);
  expect(result.page).toContain("Download file");
});

it("offers the original when the converted PDF breaks off, and says when it took too long", async () => {
  const cut = await convertWith((_request, response) => { response.writeHead(200, { "content-length": "9000" }); response.write("%PDF-1.7", () => response.destroy()); });
  expect(cut.paths).toEqual(["index.html", "original/deck.pptx"]);
  const stalled = await convertWith((_request, response) => { response.writeHead(200); response.write("%PDF-1.7"); }, 400);
  expect(stalled.paths).toEqual(["index.html", "original/deck.pptx"]);
  expect(stalled.page).toContain("Conversion timed out");
});

it("downloads the original from the viewer, wherever the upload put it", async () => {
  const session = await createUploadSession({ ownerKey: "a:test" });
  await getUploads().writeFileToVersion(session.siteId, session.versionId, "report.pdf", u8("%PDF-1.7 report"));
  const { slug } = await commitUploadedVersion(new Request(origin), {
    session, entry: "index.html", document: { format: "pdf", name: "report.pdf", relpath: "report.pdf" }, ctx: testAudit(),
  });
  const open = (path: string) => GET(new Request(new URL(path, `${origin}/api/preview/${slug}/`), { headers: { "sec-fetch-dest": "iframe" } }),
    { params: Promise.resolve({ slug, path: path ? path.split("?")[0].split("/") : undefined }) });
  const link = /id="dl" href="([^"]+)"/.exec(await (await open("")).text())![1];
  const file = await open(link);
  expect(file.headers.get("content-type")).toBe("application/pdf");
  expect(file.headers.get("content-disposition")).toContain("attachment");
});

it("still sends a still page when a card opens the artifact through a share link", async () => {
  const { site } = await createSite({ mode: "file", filename: "report.pdf", bytes: u8("%PDF-1.7 report") });
  const token = "card-link-token-0123456789";
  await createShare({ id: "card", siteId: site.id, tokenHash: sha256hex(token), policy: "public", passcodeHash: null, label: null, createdBy: null, createdAnonId: null, expiresAt: null });
  const exchange = await GET(new Request(`${origin}/api/preview/${site.slug}?thumb=1&share=${token}`), { params: Promise.resolve({ slug: site.slug }) });
  expect(exchange.status).toBe(307);
  const target = new URL(exchange.headers.get("location")!, origin);
  const poster = await GET(new Request(target), { params: Promise.resolve({ slug: decodeURIComponent(target.pathname.split("/")[3]) }) });
  expect(poster.status).toBe(200);
  const html = await poster.text();
  expect(html).toContain("report.pdf");
  expect(html).not.toContain("<script");
});

it("wakes every subscriber after the database listener reconnects, because it may have missed something", async () => {
  vi.stubEnv("RESLOPE_DB_DRIVER", "postgres");
  vi.useFakeTimers();
  const data = vi.fn(), version = vi.fn();
  subscribeSiteData("site", data);
  subscribeSiteVersion("site", version);
  expect(await siteVersionListenerReady()).toBe(true);
  expect(data).not.toHaveBeenCalled();
  listeners[0].emit("error", new Error("connection lost"));
  await vi.advanceTimersByTimeAsync(3_000);
  expect(await siteVersionListenerReady()).toBe(true);
  expect(listeners.map(client => client.queries)).toEqual([["LISTEN reslope_events"], ["LISTEN reslope_events"]]);
  expect(data).toHaveBeenCalledOnce();
  expect(version).toHaveBeenCalledOnce();
  vi.unstubAllEnvs();
});

it("lists opens for any positive limit", async () => {
  const { site } = await createSite({ mode: "paste", html: "<h1>Seen</h1>" });
  await recordSiteOpen({ shareId: null, siteId: site.id, userId: null, anonId: "reader", ip: null, userAgent: null, viewedAt: Date.now() }, 0);
  const list = async (limit: string) => (await (await views(new Request(`${origin}/api/v1/artifacts/${site.slug}/views?limit=${limit}`, { headers: { "x-edit-token": site.editToken } }),
    { params: Promise.resolve({ slug: site.slug }) })).json()).views?.length;
  for (const limit of ["1", "0", "-3", "many", "0.5", "9999"]) expect(await list(limit), limit).toBe(1);
});

it("keeps one look at the data waiting while a slow one runs, however many changes arrive", async () => {
  vi.useFakeTimers();
  let change = () => {}, looks = 0;
  const digest = async () => { looks++; await new Promise(resolve => setTimeout(resolve, 2_000)); return String(looks); };
  const feed = openFeed({
    data: async () => ({ policy: "same", digest }), version: async () => ({}), ready: async () => true,
    subscribe: (topic, wake) => { if (topic === "data") change = wake; return () => {}; },
  }, { slug: "site", page: "v1", shown: "v1", hasData: true, policy: "same", signal: new AbortController().signal });
  for (let i = 0; i < 100; i++) { change(); await vi.advanceTimersByTimeAsync(100); }
  await vi.advanceTimersByTimeAsync(20_000);
  expect(looks).toBeLessThanOrEqual(7); // ten seconds of changes, two seconds a look, the first one and the last one
  await feed.cancel();
  vi.useRealTimers();
});

it("keeps the uploaded deck format through replacement and rollback without reading the files in the feed", async () => {
  const { editSite, replaceDocument, rollbackTo } = await import("@/lib/sites");
  const { readExplore } = await import("../apps/api/src/directory");
  const { site, version } = await createSite({ mode: "file", filename: "launch.pptx", bytes: u8("PK\x03\x04 slides") });
  const listed = async () => (await (await readExplore(new Request(origin))).json()).sites.find((s: { slug: string }) => s.slug === site.slug);
  expect(await listed()).toMatchObject({ kind: "document", documentFormat: "pptx" });
  const edited = await editSite(site.slug, { capabilities: { db: {} } }, testAudit(), version.id);
  expect(edited).toMatchObject({ version: { documentFormat: "pptx", source: "edit" } });
  expect(await listed()).toMatchObject({ documentFormat: "pptx" });
  await replaceDocument(site.slug, { mode: "file", filename: "brief.pdf", bytes: u8("%PDF-1.7") }, testAudit());
  expect(await listed()).toMatchObject({ documentFormat: "pdf" });
  await rollbackTo(site.slug, version.id, testAudit());
  expect(await listed()).toMatchObject({ documentFormat: "pptx" });
});
