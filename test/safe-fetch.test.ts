import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { RequestOptions } from "node:https";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __setSafeFetchTransportForTests, safeFetch } from "@/lib/safe-fetch";

const { lookup, request } = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup }));
vi.mock("node:https", () => ({ request }));

const host = "feed.example.com";
const url = `https://${host}/rows`;
const publicV4 = { address: "104.18.32.47", family: 4 };
const publicV6 = { address: "2606:4700::1111", family: 6 };
const loopback = { address: "127.0.0.1", family: 4 };
const maxBytes = 2 * 1024 * 1024;

function serve(statusCode = 200, headers = {}) {
  const body = Object.assign(new PassThrough(), { statusCode, headers });
  request.mockImplementation((_url: URL, options: RequestOptions, onResponse: (body: PassThrough) => void) => {
    options.signal?.addEventListener("abort", () => body.destroy(), { once: true });
    return Object.assign(new EventEmitter(), { end: vi.fn(() => onResponse(body)) });
  });
  return body;
}

beforeEach(() => {
  lookup.mockReset().mockResolvedValue([publicV4]);
  request.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("safeFetch", () => {
  it.each([
    [`http://${host}/rows`, host],
    [`https://other.example.com/rows`, host],
    [`https://sub.${host}/rows`, host],
    [`https://${host}@other.example.com/rows`, host],
    ["https://127.1/rows", "127.0.0.1"],
    ["https://[::1]/rows", "[::1]"],
    ["https://feed.internal/rows", "feed.internal"],
  ])("rejects %s before DNS", async (target, allowedHost) => {
    await expect(safeFetch(target, { allowedHost })).rejects.toMatchObject({ code: "host" });
    expect(lookup).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("requires port 443 by default and matches an explicitly allowed port", async () => {
    const alternate = `https://${host}:8443/rows`;
    await expect(safeFetch(alternate, { allowedHost: host })).rejects.toMatchObject({ code: "host" });
    await expect(safeFetch(alternate, { allowedHost: host, allowedPort: 9443 })).rejects.toMatchObject({ code: "host" });
    await expect(safeFetch(`https://${host}:0/rows`, { allowedHost: host, allowedPort: 0 })).rejects.toMatchObject({ code: "host" });
    expect(lookup).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();

    serve().end("rows");
    const res = await safeFetch(alternate, { allowedHost: host, allowedPort: 8443 });
    expect(await res.text()).toBe("rows");
    expect(request.mock.calls[0][0].port).toBe("8443");
  });

  it("disallows installing a test transport in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(() => __setSafeFetchTransportForTests({ fetch: vi.fn() })).toThrow(/test/);
    } finally {
      vi.unstubAllEnvs();
      __setSafeFetchTransportForTests(null);
    }
  });

  it.each([
    "127.0.0.1", "169.254.169.254", "10.0.0.1", "172.31.255.255", "192.168.1.1",
    "100.64.0.0", "100.127.255.255", "0.0.0.0", "198.18.0.1", "224.0.0.1",
    "::", "0:0:0:0:0:0:0:1", "fe80::1", "fd00::1", "::ffff:127.0.0.1",
    "0:0:0:0:0:FFFF:a00:1", "::ffff:6440:1", "ff02::1", "2002:7f00:1::1", "2001:db8::1",
  ])("rejects mixed DNS answers containing %s", async (address) => {
    lookup.mockResolvedValue([publicV4, { address }]);
    await expect(safeFetch(url, { allowedHost: host })).rejects.toMatchObject({ code: "host" });
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses DNS failures and empty answers without a connection", async () => {
    lookup.mockRejectedValueOnce(new Error("ENOTFOUND")).mockResolvedValueOnce([]);
    await expect(safeFetch(url, { allowedHost: host })).rejects.toMatchObject({ code: "dns" });
    await expect(safeFetch(url, { allowedHost: host })).rejects.toMatchObject({ code: "host" });
    expect(request).not.toHaveBeenCalled();
  });

  it("pins socket lookups to the checked answers and verifies TLS for the requested host", async () => {
    lookup.mockResolvedValueOnce([publicV6, publicV4]).mockResolvedValue([loopback]);
    serve().end("rows");
    const response = await safeFetch(url, {
      allowedHost: host,
      headers: { host: "other.example.com", authorization: "Bearer fixture" },
    });

    expect(await response.text()).toBe("rows");
    expect(lookup).toHaveBeenCalledExactlyOnceWith(host, { all: true });
    const [target, options] = request.mock.calls[0] as [URL, RequestOptions];
    expect(target.href).toBe(url);
    expect(options).toMatchObject({
      servername: host,
      rejectUnauthorized: true,
      agent: false,
      headers: { host, authorization: "Bearer fixture" },
    });
    const all = vi.fn();
    const single = vi.fn();
    options.lookup!(host, { all: true }, all);
    options.lookup!(host, { family: 4 }, single);
    expect(all).toHaveBeenCalledExactlyOnceWith(null, [publicV6, publicV4]);
    expect(single).toHaveBeenCalledExactlyOnceWith(null, publicV4.address, 4);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("normalizes a public IPv4-mapped DNS answer to its IPv4 socket destination", async () => {
    lookup.mockResolvedValue([{ address: "::ffff:6812:202f", family: 6 }]);
    serve().end();
    await safeFetch(url, { allowedHost: host });
    const options: RequestOptions = request.mock.calls[0][1];
    const callback = vi.fn();
    options.lookup!(host, { all: true }, callback);
    expect(callback).toHaveBeenCalledExactlyOnceWith(null, [publicV4]);
  });

  it("refuses redirects and closes the response without contacting the destination", async () => {
    const body = serve(302, { location: "https://other.example.com/rows" });
    await expect(safeFetch(url, { allowedHost: host })).rejects.toMatchObject({ code: "request" });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(body.destroyed).toBe(true);
  });

  it("preserves the status for HTTP errors without waiting for the body", async () => {
    const body = serve(401);
    await expect(safeFetch(url, { allowedHost: host })).rejects.toMatchObject({ code: "status", status: 401 });
    expect(body.destroyed).toBe(true);
  });

  it("stops a slow body 20 seconds after starting DNS, even when data keeps arriving", async () => {
    vi.useFakeTimers();
    const body = serve();
    let finishLookup!: (addresses: unknown[]) => void;
    lookup.mockReturnValue(new Promise((resolve) => { finishLookup = resolve; }));
    const outcome = expect(safeFetch(url, { allowedHost: host })).rejects.toThrow(/deadline/);
    await vi.advanceTimersByTimeAsync(10_000);
    finishLookup([publicV4]);
    body.write("first");
    await vi.advanceTimersByTimeAsync(9_999);
    body.write("second");
    expect(body.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await outcome;
    expect(body.destroyed).toBe(true);
  });

  it("never opens a socket when DNS completes after the deadline", async () => {
    vi.useFakeTimers();
    let finishLookup!: (addresses: unknown[]) => void;
    lookup.mockReturnValue(new Promise((resolve) => { finishLookup = resolve; }));
    const outcome = expect(safeFetch(url, { allowedHost: host })).rejects.toThrow(/deadline/);
    await vi.advanceTimersByTimeAsync(20_000);
    await outcome;
    finishLookup([publicV4]);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).not.toHaveBeenCalled();
  });

  it("stops a body as soon as it exceeds 2 MiB without a content length", async () => {
    const body = serve();
    body.write(Buffer.alloc(maxBytes));
    body.write("!");
    await expect(safeFetch(url, { allowedHost: host })).rejects.toMatchObject({ code: "size" });
    expect(body.destroyed).toBe(true);
  });

  it("rejects an advertised oversize body without waiting for any bytes", async () => {
    const body = serve(200, { "content-length": String(maxBytes + 1) });
    await expect(safeFetch(url, { allowedHost: host, maxBytes: maxBytes + 1 })).rejects.toMatchObject({ code: "size" });
    expect(body.destroyed).toBe(true);
  });

  it("accepts exactly the cap and applies a caller's smaller cap", async () => {
    serve().end(Buffer.alloc(maxBytes));
    const res = await safeFetch(url, { allowedHost: host });
    expect((await res.arrayBuffer()).byteLength).toBe(maxBytes);
    serve().end("é");
    await expect(safeFetch(url, { allowedHost: host, maxBytes: 1 })).rejects.toMatchObject({ code: "size" });
  });

  it.each(["gzip, gzip", "identity, br", "unknown", "x-gzip", ""])("refuses content encoding %j before reading", async (encoding) => {
    const body = serve(200, { "content-encoding": encoding });
    await expect(safeFetch(url, { allowedHost: host, timeoutMs: 100 })).rejects.toThrow(/content encoding/);
    expect(body.destroyed).toBe(true);
  });

  it("accepts identity encoding", async () => {
    serve(200, { "content-encoding": "identity" }).end("rows");
    const response = await safeFetch(url, { allowedHost: host });
    expect(await response.text()).toBe("rows");
  });

  it("reads compressed responses and caps decompressed bytes too", async () => {
    const headers = { "content-encoding": "gzip" };
    const compressed = gzipSync("rows");
    serve(200, { ...headers, "content-length": String(compressed.length), "content-type": "text/plain" }).end(compressed);
    const response = await safeFetch(url, { allowedHost: host });
    expect(await response.text()).toBe("rows");
    expect(response.headers.has("content-encoding")).toBe(false);
    expect(response.headers.has("content-length")).toBe(false);
    expect(response.headers.get("content-type")).toBe("text/plain");
    serve(200, headers).end(gzipSync(Buffer.alloc(maxBytes + 1)));
    await expect(safeFetch(url, { allowedHost: host })).rejects.toMatchObject({ code: "size" });
  });
});
