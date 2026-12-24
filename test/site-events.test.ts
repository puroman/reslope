import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { streamSiteVersions } from "@/lib/application/site-version-events";
import { closeDbForTests } from "@/lib/db";
import { __resetRateLimitForTests, checkRateLimit } from "@/lib/ratelimit";
import * as channel from "@/lib/site-events";
import { createSite, editSite, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { committed, testAudit } from "./helpers";
import { updateSiteVisibility } from "./fixtures/stored";

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetRateLimitForTests();
  await closeDbForTests();
});

const audit = testAudit({ actor: { kind: "anon", anonId: "draft-reader", userId: null } });
const headers = { "x-real-ip": "203.0.113.77" };

async function publication() {
  const { site, version } = await createSite({ mode: "paste", html: "<h1>Outline</h1>" }, {}, audit);
  const edit = async (text: string) => committed(await editSite(site.slug, { content: `<h1>${text}</h1>` }, audit)).version.id;
  const restore = () => rollbackTo(site.slug, version.id, audit);
  const connect = (shown?: string, method = "GET", peer?: HeadersInit) => {
    const controller = new AbortController();
    const close = () => controller.abort();
    onTestFinished(close);
    const url = new URL("/api/v1/artifacts/" + site.slug + "/events", "https://reader.example");
    if (shown) url.searchParams.set("version", shown);
    const request = new Request(url, { headers: peer, method, signal: controller.signal });
    return { close, response: streamSiteVersions(request, { params: Promise.resolve({ slug: site.slug }) }) };
  };
  return { site, version, edit, restore, connect };
}

describe("Publication signals", () => {
  it("announces the edit, conditional replacement and rollback in commit order", async () => {
    const { site, edit, version, restore } = await publication();
    const seen: string[] = [];
    const stop = channel.subscribeSiteVersion(site.id, event => { if (event) seen.push(event.versionId); });
    onTestFinished(stop);
    await channel.siteVersionListenerReady();
    const revision = await edit("Draft");
    const replace = (expected: string) => replaceSiteContent(site.slug, { mode: "paste", html: "<p>Final</p>" }, audit, expected);
    const latest = committed(await replace(revision)).version.id;
    expect(await replace(version.id)).toMatchObject({ conflict: true });
    const rollback = committed(await restore());
    await vi.waitFor(() => expect(seen).toEqual([revision, latest, rollback.version.id]));
    expect(rollback.version.id).not.toBe(latest);
  });

  it("delivers nothing to an unsubscribed reader", async () => {
    const id = randomUUID(), receive = vi.fn();
    const stop = channel.subscribeSiteVersion(id, receive);
    await channel.siteVersionListenerReady();
    stop();
    channel.notifySiteVersion(id, randomUUID());
    expect(receive).not.toHaveBeenCalled();
  });
});

async function frames(source: ReturnType<Awaited<ReturnType<typeof publication>>["connect"]>) {
  const response = await source.response;
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(response.headers.get("x-accel-buffering")).toBe("no");
  const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  const next = async () => (await stream.read()).value;
  const hello = async () => {
    const opening = await next();
    expect(opening).toContain("event: hello");
    expect(opening).toContain("retry:");
    expect(opening).not.toContain(": connected");
  };
  const revision = async () => {
    const frame = await next();
    expect(frame).toContain("event: version");
    return JSON.parse(frame!.split("data: ")[1]);
  };
  return { hello, revision, next, close: source.close };
}

describe("The event stream", () => {
  it("sends the published id and ordinal and closes on browser disconnect", async () => {
    const { site, connect, edit } = await publication();
    const stream = await frames(connect());
    await stream.hello();
    const versionId = await edit("Published");
    expect(await stream.revision()).toEqual({ slug: site.slug, versionId, versionNumber: 2 });
    stream.close();
    expect(await stream.next()).toBeUndefined();
  });

  it("treats rollback as a fourth publication", async () => {
    const { edit, connect, restore } = await publication();
    await edit("April");
    await edit("May");
    const stream = await frames(connect());
    await stream.hello();
    await restore();
    expect((await stream.revision()).versionNumber).toBe(4);
    stream.close();
  });

  it("catches up a reader who rendered before the latest commit", async () => {
    const { connect, edit, version } = await publication();
    const expected = await edit("Revised before connection");
    const stream = await frames(connect(version.id));
    await stream.hello();
    expect((await stream.revision()).versionId).toBe(expected);
    stream.close();
  });

  it("checks again on the first heartbeat when live delivery is unavailable", async () => {
    const { connect, version, edit } = await publication();
    vi.spyOn(channel, "siteVersionListenerReady").mockResolvedValue(false);
    vi.spyOn(channel, "subscribeSiteVersion").mockReturnValue(() => {});
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const stream = await frames(connect(version.id));
    const received = vi.fn(), pending = stream.next().then(received);
    const expected = await edit("Recovered");
    await vi.advanceTimersByTimeAsync(24_999);
    expect(received).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(received).toHaveBeenCalledWith(": keepalive\n\n");
    expect((await stream.revision()).versionId).toBe(expected);
    stream.close();
  });

  it.each(["GET", "HEAD"])("conceals private streams on %s", async method => {
    const { site, connect } = await publication();
    await updateSiteVisibility(site.id, "private");
    expect((await connect(undefined, method).response).status).toBe(404);
  });

  it("allows forty reconnects for a four-write burst and keeps writes available", async () => {
    const { connect } = await publication();
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "4");
    vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "1");
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    for (let attempt = 1; attempt <= 41; attempt++) {
      const { response, close } = connect(undefined, "GET", headers);
      expect((await response).status, "connection " + attempt).toBe(attempt <= 40 ? 200 : 429);
      close();
    }
    expect(() => checkRateLimit(new Request("https://reader.example/api/v1/artifacts/notes/versions", { headers }))).not.toThrow();
  });
});
