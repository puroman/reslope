import { afterEach, describe, expect, it, vi } from "vitest";
import { zipSync } from "fflate";
import { assertContentLengthWithinLimit, PayloadTooLargeError } from "@/lib/api-http";
import { unzip } from "@/lib/archives/zip";
import { limits } from "@/lib/config";
import { closeDbForTests } from "@/lib/db";
import { __resetRateLimitForTests, checkRateLimit, clientKey, RateLimitError } from "@/lib/ratelimit";
import { createSite, editSite, getSiteView } from "@/lib/sites";
import { normalizeUpload } from "@/lib/upload";
import { folderFiles, testAudit } from "./helpers";

afterEach(async () => {
  vi.unstubAllEnvs();
  __resetRateLimitForTests();
  await closeDbForTests();
});

const mb = 1024 * 1024;
const set = (key: string, value: number | string) => vi.stubEnv("RESLOPE_" + key, String(value));
const post = (headers: Record<string, string>) => new Request("http://x/api/v1/artifacts", { method: "POST", headers });

describe("Archive expansion", () => {
  const pack = (count: number, bytes: number) => {
    const entries = Array.from({ length: count }, (_, index) => ["part-" + index + ".bin", new Uint8Array(bytes)]);
    return zipSync(Object.fromEntries(entries));
  };
  const upload = (bytes: Uint8Array) => normalizeUpload({ mode: "zip", bytes });

  it("counts all three compressed entries toward the site budget", () => {
    set("MAX_BYTES", 50 * mb);
    set("MAX_FILE_BYTES", 32 * mb);
    const archive = pack(3, 20 * mb);
    expect(archive.length).toBeLessThan(mb);
    expect(() => upload(archive)).toThrow(/zip bomb|too large after decompression/);
  });
  it.each([[32, 60], [1, 2]])("enforces a %i MiB file cap on a %i MiB entry", (limit, size) => {
    set("MAX_FILE_BYTES", limit * mb);
    expect(() => upload(pack(1, size * mb))).toThrow(/too large/);
  });
  it("bounds output in the inflater itself", () => {
    set("MAX_FILE_BYTES", 32 * mb);
    expect(() => unzip(pack(1, 60 * mb), limits)).toThrow(/too large|zip bomb/);
  });
  it.each(["reader", "upload"])("stops seven entries at a five-file limit in the %s", layer => {
    set("MAX_FILES", 5);
    const archive = zipSync(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`f${i}.txt`, new Uint8Array([65])])));
    expect(() => layer === "reader" ? unzip(archive, limits) : upload(archive)).toThrow(/Too many files/);
  });
  it("recognizes the entry point and preserves nested files", () => {
    const html = { "index.html": Buffer.from("<h1>ok</h1>") };
    const site = upload(zipSync(html));
    expect(site.entry).toBe("index.html");
    expect(site.files).toHaveLength(1);
    const contents = unzip(zipSync({ "index.html": Buffer.from("<h1>hi</h1>"), "a/app.js": Buffer.from("x=1") }), limits);
    expect(contents.map(item => item.name).sort()).toEqual(["a/app.js", "index.html"]);
    expect(Buffer.from(contents.find(item => item.name === "index.html")!.bytes).toString()).toBe("<h1>hi</h1>");
  });
});

describe("Before buffering a request", () => {
  const check = (length?: number | string) => assertContentLengthWithinLimit(post(length === undefined ? {} : { "content-length": String(length) }));
  it.each([1024, undefined, "not-a-number"])("leaves length %s to subsequent validation", value => {
    expect(() => check(value)).not.toThrow();
  });
  it("rejects a body beyond the request allowance", () => {
    expect(() => check(Math.ceil(limits.maxBytes * 1.5) + 1)).toThrow(PayloadTooLargeError);
  });
  it("allows 200 MiB under an explicit 500 MiB inline cap", () => {
    set("INLINE_UPLOAD_MAX_BYTES", 500 * mb);
    expect(() => check(200 * mb)).not.toThrow();
  });
  it("still rejects 200 MiB when only the site budget grows", () => {
    set("MAX_BYTES", 2000 * mb);
    expect(() => check(200 * mb)).toThrow(PayloadTooLargeError);
  });
});

describe("Request budgets by gateway peer", () => {
  function budget(burst = 1) {
    set("RATE_LIMIT", "on");
    set("RATE_LIMIT_BURST", burst);
    return (ip: string, now: number) => checkRateLimit(post({ "x-forwarded-for": ip }), now);
  }
  it("restores exactly one token after one minute", () => {
    set("RATE_LIMIT_PER_MIN", 1);
    const send = budget(3);
    const call = (time: number) => send("10.0.0.1", time);
    for (let i = 0; i < 3; i++) call(1_000_000);
    expect(() => call(1_000_000)).toThrow(RateLimitError);
    call(1_060_000);
    expect(() => call(1_060_000)).toThrow(RateLimitError);
  });
  it("keeps capacity independent across two peers", () => {
    const send = budget();
    send("1.1.1.1", 2_000_000);
    expect(() => send("1.1.1.1", 2_000_000)).toThrow(RateLimitError);
    send("2.2.2.2", 2_000_000);
  });
  it("bypasses accounting when disabled", () => {
    const send = budget();
    set("RATE_LIMIT", "off");
    for (let n = 0; n < 50; n++) send("3.3.3.3", 3_000_000);
  });
  it.each([
    ["5.5.5.5", "1.1.1.1, 5.5.5.5", "5.5.5.5"], ["5.5.5.5", "6.6.6.6", "5.5.5.5"],
    ["", "fake-left, 9.9.9.9", "9.9.9.9"], ["", "", "unknown"],
  ])("selects the peer for direct %s and forwarded %s", (direct, chain, expected) => {
    const headers = new Headers();
    if (direct) headers.set("x-real-ip", direct);
    if (chain) headers.set("x-forwarded-for", chain);
    expect(clientKey(new Request("http://x", { headers }))).toBe(expected);
  });
  it("counts requests with changing leftmost hops together", () => {
    budget();
    const send = (n: number) => checkRateLimit(post({ "x-real-ip": "7.7.7.7", "x-forwarded-for": `spoof-${n}, 7.7.7.7` }), 4_100_000);
    send(1);
    expect(() => send(2)).toThrow(RateLimitError);
  });
  it.each([["abc", 4_200_000], ["ABC", 5_000_000]] as const)("evicts the oldest accepted client in %s", (keys, time) => {
    const [a, b, c] = keys;
    const send = budget();
    set("RATE_LIMIT_MAX_KEYS", 2);
    send(a, time);
    send(b, time);
    if (a === "A") expect(() => send(a, time)).toThrow(RateLimitError);
    send(c, time);
    send(a, time);
  });
});

it.each([
  ["file", "x", 100, undefined, "y".repeat(500)],
  ["tree", "small", 1000, 200, "z".repeat(300)],
] as const)("keeps the previous folder version when an edit exceeds the %s limit", async (_, text, file, total, content) => {
  const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "<h1>hi</h1>", "a.txt": text }) });
  set("MAX_FILE_BYTES", file);
  if (total) set("MAX_BYTES", total);
  await expect(editSite(site.slug, { path: "a.txt", content }, testAudit())).rejects.toThrow(/too large/);
  expect((await getSiteView(site.slug))?.version.id).toBe(site.currentVersionId);
});
