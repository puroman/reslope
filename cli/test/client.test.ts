import { unzipSync, zipSync } from "fflate";
import { expect, vi } from "vitest";
import { ApiError, ReslopeClient } from "../src/client.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

const baseUrl = "https://books.example.test";
const sleep = async () => {};
const signed = (server: FakeServer, retries?: number) =>
  new ReslopeClient({ baseUrl: server.url + "/", token: server.token(), sleep, retries });
const html = "<html><head></head><body>Currents</body></html>";
const home = "index.html";
const unavailable = () => Response.json({ error: "offline" }, { status: 503 });

it("resolves a library path and keeps external share links absolute", ({ server }) => {
  const client = signed(server);
  expect(client.baseUrl).toBe(server.url);
  expect(client.absolute("/s/maps")).toBe(server.url + "/s/maps");
  const outside = "https://archive.example.test/v/entry";
  expect(client.absolute(outside)).toBe(outside);
});

it("keeps one mount prefix on both API calls and returned links", async () => {
  const mount = baseUrl + "/reslope";
  const send = vi.fn<typeof fetch>(async () => Response.json({ user: null }));
  const client = new ReslopeClient({ baseUrl: mount, token: "fixture", fetch: send });
  for (const path of ["/s/bay", "/reslope/s/bay"]) expect(client.absolute(path)).toBe(mount + "/s/bay");
  const other = "https://archive.example.test/v/item";
  expect(client.absolute(other)).toBe(other);
  await client.me();
  expect(String(send.mock.calls[0][0])).toBe(mount + "/api/v1/auth/me");
});

it("sends a bearer to the account endpoint and reads the published skill", async ({ server }) => {
  const client = signed(server);
  await client.me();
  expect(server.state.requests.at(-1)?.auth).toMatch(/^Bearer ahp_/);
  expect(await client.skill()).toContain("**Base URL**");
});

it("matches the first version of a pasted page to the site record", async ({ server }) => {
  const client = signed(server);
  const entry = await client.createPaste(html, "Currents");
  expect(entry).toMatchObject({ kind: "single", url: "/s/" + entry.slug });
  const info = await client.getSite(entry.slug);
  expect(info).toMatchObject({ title: "Currents", files: [home] });
  const history = await client.listVersions(entry.slug);
  expect(history.versions).toHaveLength(1);
  expect(history.currentVersionId).toBe(info.version.id);
});

it("delivers a PDF containing both NUL and non-UTF8 bytes unchanged", async ({ server }) => {
  const source = Buffer.from("25504446ff00fe", "hex");
  const result = await signed(server).createFile("charts.pdf", source, undefined);
  expect(result).toMatchObject({ title: "charts", kind: "document" });
  const saved = server.state.sites.get(result.slug)!.versions[0].files;
  expect(Buffer.from(saved["charts.pdf"])).toEqual(source);
});

it("attaches the winning revision to a rejected edit", async ({ server }) => {
  const client = signed(server);
  const { slug } = await client.createPaste(html);
  const base = (await client.listVersions(slug)).currentVersionId;
  const saved = await client.edit(slug, { content: "<p>North</p>" }, base);
  expect(saved.versionId).not.toBe(base);
  const edit = client.edit(slug, { content: "<p>South</p>" }, base);
  await expect(edit).rejects.toBeInstanceOf(ApiError);
  await expect(edit).rejects.toMatchObject({ status: 409, currentVersionId: saved.versionId });
});

it("exports the version header and appends a rollback after a stylesheet edit", async ({ server }) => {
  const client = signed(server);
  const files = { [home]: Buffer.from(html), "map.css": Buffer.from("body{}") };
  const page = await client.createZip(zipSync(files), "Styles");
  expect(page.kind).toBe("folder");
  const { zip, versionId } = await client.export(page.slug);
  const history = () => client.listVersions(page.slug);
  expect(versionId).toBe((await history()).currentVersionId);
  expect(Object.keys(unzipSync(zip)).sort()).toEqual([home, "map.css"]);
  await client.edit(page.slug, { path: "map.css", content: "body{color:teal}" });
  const restored = await client.rollback(page.slug, versionId!);
  expect(restored.versionId).not.toBe(versionId);
  expect((await history()).versions).toHaveLength(3);
});

it("streams the page file into the reserved version", async ({ dir, server }) => {
  const client = signed(server);
  const { versionId } = await client.openUpload({ title: "Field log" });
  const receipt = await client.uploadFile(versionId, home, put(dir, home, html));
  expect(receipt).toEqual({ bytes: 47, relpath: home });
  expect(await client.commitUpload(versionId)).toMatchObject({ versionId, title: "Field log" });
});

it("passes the concurrency guard on a staged commit", async () => {
  const addresses: URL[] = [];
  const client = new ReslopeClient({ baseUrl, token: "fixture", fetch: async input => {
    addresses.push(new URL(String(input)));
    return Response.json({ versionId: "ver_after" });
  } });
  await client.commitUpload("ver_draft", undefined, "ver_before");
  expect(addresses.at(-1)?.searchParams.get("expected_version")).toBe("ver_before");
});

it("distinguishes public URLs from links with generated codes", async ({ server }) => {
  const client = signed(server);
  const { slug } = await client.createPaste(html);
  const link = await client.createShare(slug, { policy: "public" });
  expect(link.share.policy).toBe("public");
  expect(link.url).toBe(server.url + "/v/" + link.token);
  expect((await client.createShare(slug, { policy: "passcode" })).passcode).toBe("123456");
});

it("rejects adding a code to a public link", async ({ server }) => {
  const client = signed(server);
  const { slug } = await client.createPaste(html);
  await expect(client.createShare(slug, { policy: "public", passcode: "123" })).rejects.toMatchObject({ status: 400 });
});

it("lists the new title and returns a 404 after deletion", async ({ server }) => {
  const client = signed(server);
  const { slug } = await client.createPaste(html, "draft");
  const title = "Current tables";
  expect((await client.rename(slug, title)).title).toBe(title);
  expect((await client.mySites()).owned).toContainEqual(expect.objectContaining({ slug, title }));
  expect(await client.delete(slug)).toEqual({ slug, deleted: true });
  await expect(client.getSite(slug)).rejects.toMatchObject({ status: 404, message: "site not found" });
});

it("requires a personal identity to list owned pages", async ({ server }) => {
  const client = new ReslopeClient({ baseUrl: server.url, sleep });
  expect(client.authenticated).toBe(false);
  await expect(client.mySites()).rejects.toMatchObject({ status: 401 });
});

it("recovers from two consecutive rate responses", async ({ server }) => {
  server.state.rateLimitNext = 2;
  expect((await signed(server).me()).user?.email).toBe("user@example.com");
  expect(server.state.requests).toHaveLength(3);
});

it("surfaces throttling when the single retry runs out", async ({ server }) => {
  server.state.rateLimitNext = 10;
  await expect(signed(server, 1).me()).rejects.toMatchObject({ status: 429, message: "rate limited" });
  expect(server.state.requests).toHaveLength(2);
});

it.each([
  ["https", "__Host-reslope_anon"], ["http", "reslope_anon"],
])("retains only the appropriate upload cookie for %s", async (scheme, name) => {
  const sent: (string | null)[] = [];
  const identity = name + "=pending";
  const client = new ReslopeClient({ baseUrl: scheme + "://shelf.example.test", token: "operator", fetch: async (_, init) => {
    sent.push(new Headers(init?.headers).get("cookie"));
    const headers = new Headers();
    headers.append("set-cookie", identity + "; Path=/; Secure; HttpOnly");
    headers.append("set-cookie", "session=other; Path=/; Secure");
    if (scheme === "https") headers.append("set-cookie", "reslope_anon=wrong; Path=/");
    return Response.json({ versionId: "ver_pending" }, { headers });
  } });
  const { versionId } = await client.openUpload({});
  await client.uploadBytes(versionId, home, Buffer.from(html));
  await client.commitUpload(versionId);
  expect(sent).toEqual([null, identity, identity]);
});

it("preserves tenant, share and bearer headers together through read and write", async () => {
  const seen: Headers[] = [];
  const client = new ReslopeClient({ baseUrl, token: "member", tenantId: "bay", shareToken: "chart", fetch: async (_, options) => {
    seen.push(new Headers(options?.headers));
    return Response.json({});
  } });
  await client.getSite("tide");
  await client.createShare("tide", { policy: "people", mode: "view", versionId: "ver_map" });
  expect(seen).toHaveLength(2);
  for (const headers of seen) expect(Object.fromEntries(headers)).toMatchObject({
    authorization: "Bearer member", "x-artifact-tenant": "bay", "x-artifact-share": "chart",
  });
});

it("never resends an unkeyed creation on service failure", async () => {
  const send = vi.fn(async () => unavailable());
  const client = new ReslopeClient({ baseUrl, token: "member", sleep, fetch: send });
  await expect(client.createPaste(html)).rejects.toMatchObject({ status: 503 });
  expect(send).toHaveBeenCalledTimes(1);
});

it("reopens the entire stream on retryable failure", async ({ dir }) => {
  const sent: string[] = [];
  const client = new ReslopeClient({ baseUrl, sleep, fetch: async (url, init) => {
    sent.push(await new Request(url, init).text());
    return sent.length === 1 ? unavailable() : Response.json({ bytes: 11, relpath: home });
  } });
  await client.uploadFile("ver_maps", home, put(dir, home, "stream body"));
  expect(sent).toEqual(["stream body", "stream body"]);
});

const uploadLimits = { maxBytes: 1000, maxFileBytes: 900, maxFiles: 50 };
const account = () => Response.json({ oidcEnabled: false, user: { id: "sailor" }, uploadLimits });

it("shares identity and limits until the workspace context changes", async () => {
  const fetch = vi.fn(async () => account());
  const client = new ReslopeClient({ baseUrl, token: "member", fetch });
  const [identity, limits] = await Promise.all([client.recoveryIdentity(), client.uploadLimits()]);
  expect(limits).toEqual(uploadLimits);
  expect(identity).toBeTruthy();
  await client.uploadLimits();
  await client.recoveryIdentity();
  expect(fetch).toHaveBeenCalledTimes(1);
  await client.me();
  expect(fetch).toHaveBeenCalledTimes(2);
  client.setContext({ tenantId: "harbor" });
  expect(await client.recoveryIdentity()).not.toBe(identity);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("drops a failed shared lookup so the next preflight can recover", async () => {
  const fetch = vi.fn(async () => account()).mockResolvedValueOnce(unavailable());
  const client = new ReslopeClient({ baseUrl, token: "member", retries: 0, fetch });
  const calls = await Promise.allSettled([client.uploadLimits(), client.recoveryIdentity()]);
  expect(calls.map(call => call.status)).toEqual(["rejected", "rejected"]);
  expect(fetch).toHaveBeenCalledTimes(1);
  await client.recoveryIdentity();
  await client.uploadLimits();
  expect(fetch).toHaveBeenCalledTimes(2);
});
