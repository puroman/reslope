import { setTimeout as pause } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as restore } from "@/lib/application/rollback";
import { POST as publish } from "@/lib/application/site-collection";
import { GET as history } from "@/lib/application/versions";
import { servePreviewFile } from "@/lib/preview";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { createSite, editSite, getSiteView, listVersions, rollbackTo } from "@/lib/sites";
import { updateSiteVisibility } from "./fixtures/stored";
import { committed, readVersionFile, testAudit } from "./helpers";

const context = (slug: string) => ({ params: Promise.resolve({ slug }) });
const page = (title: string, text: string) => "<title>" + title + "</title><body>" + text + "</body>";
const start = (title: string, text: string) => createSite({ mode: "paste", html: page(title, text) });

async function checkTimeline(slug: string, ...newestFirst: string[]) {
  const rows = await listVersions(slug);
  expect(rows?.map(row => row.id)).toEqual(newestFirst);
  expect(rows?.map(row => row.current)).toEqual(newestFirst.map((_, index) => index === 0));
  expect(rows?.map(row => row.number)).toEqual(newestFirst.map((_, index) => newestFirst.length - index));
  return rows!;
}

async function revise(title: string, first = "one", next = "two", separateTimes = false, readFirst = true) {
  const { site, version } = await start(title, first);
  if (readFirst) await checkTimeline(site.slug, version.id);
  if (separateTimes) await pause(5);
  const saved = committed(await editSite(site.slug, { content: page(title, next) }, testAudit()));
  const rows = await checkTimeline(site.slug, saved.version.id, version.id);
  expect(rows.map(row => row.source)).toEqual(["edit", "upload"]);
  return { site, original: version.id, edited: saved.version.id, rows };
}

it.each([true, false])("reports the size of the upload below the current edit, read before it = %s", async readFirst => {
  const { rows } = await revise("V", "v1", "v2", true, readFirst);
  expect(rows[1].fileCount).toBeGreaterThan(0);
  expect(rows[1].byteSize).toBeGreaterThan(0);
});

it("distinguishes a missing site from an empty timeline", async () => {
  expect(await listVersions("no-such-slug")).toBeNull();
});

it("returns the current ID for a known slug and 404 for the next lookup", async () => {
  const { site, version } = await start("R", "x");
  const read = (slug: string) => history(new Request("http://x/"), context(slug));
  const response = await read(site.slug);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    currentVersionId: version.id, versions: [{ id: version.id, current: true }],
  });
  expect((await read("nope")).status).toBe(404);
});

it("restores the original bytes in a third publication and retains both earlier trees", async () => {
  const { site, original, edited } = await revise("R", "one", "two", true);
  await pause(5);
  const result = await rollbackTo(site.slug, original);
  expect(result).not.toBeNull();
  const { version } = result!;
  expect(version.source).toBe("rollback");
  expect([original, edited]).not.toContain(version.id);
  const view = await getSiteView(site.slug);
  expect(view?.version.id).toBe(version.id);
  expect(await readVersionFile(view!.site.id, view!.version.id, "index.html")).toContain("one");
  await checkTimeline(site.slug, version.id, edited, original);
  expect(await readVersionFile(site.id, original, "index.html")).toContain("one");
  expect(await readVersionFile(site.id, edited, "index.html")).toContain("two");
});

it.each(["foreign version", "unknown version", "unknown site"])("declines a restore with target type %s", async reason => {
  const a = await start("A", "a");
  const b = await start("B", "b");
  const attempts = [
    ["foreign version", a.site.slug, b.version.id],
    ["unknown version", a.site.slug, "ver_nope"],
    ["unknown site", "no-such-slug", a.version.id],
  ];
  for (const [step, slug, id] of attempts) {
    expect(await rollbackTo(slug, id)).toBeNull();
    await checkTimeline(a.site.slug, a.version.id);
    if (step === reason) break;
  }
});

function requestRestore(slug: string, versionId: string, extra: Record<string, string>) {
  const request = new Request("http://x/", {
    method: "POST", headers: { "content-type": "application/json", ...extra },
    body: JSON.stringify({ versionId }),
  });
  return restore(request, context(slug));
}

it.each(["missing target", "missing token"])("keeps an earlier successful restore after a %s", async reason => {
  const { site, original, edited } = await revise("Rt");
  const headers = { "x-edit-token": site.editToken };
  const response = await requestRestore(site.slug, original, headers);
  expect(response.status).toBe(200);
  const { versionId } = await response.json();
  expect(versionId).toBeTruthy();
  expect([original, edited]).not.toContain(versionId);
  const unchanged = () => checkTimeline(site.slug, versionId, edited, original);
  await unchanged();
  expect((await requestRestore(site.slug, "ver_missing", headers)).status).toBe(404);
  await unchanged();
  if (reason === "missing token") {
    expect((await requestRestore(site.slug, original, {})).status).toBe(403);
    await unchanged();
  }
});

it("reads the live preview, then an older ID, and refuses a numeric pin", async () => {
  const { site, original, edited } = await revise("P", "old", "new");
  const live = await servePreviewFile(site.slug, undefined);
  expect(String(live.body)).toContain("new");
  const pinned = await servePreviewFile(site.slug, undefined, { versionId: original });
  expect(pinned.status).toBe(200);
  expect(String(pinned.body)).toContain("old");
  expect((await servePreviewFile(site.slug, undefined, { versionId: "3" })).status).toBe(404);
  await checkTimeline(site.slug, edited, original);
});

describe("publication budget", () => {
  function limit(burst: string) {
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", burst);
    vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "1");
    __resetRateLimitForTests();
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    __resetRateLimitForTests();
  });

  it("accepts two restores from the same address and refuses the third", async () => {
    const { site, original, edited } = await revise("RL");
    const headers = { "x-real-ip": "203.0.113.7", "x-edit-token": site.editToken };
    const ids = [edited, original];
    limit("2");
    for (let remaining = 2; remaining > 0; remaining--) {
      const response = await requestRestore(site.slug, original, headers);
      expect(response.status).toBe(200);
      ids.unshift((await response.json()).versionId);
      await checkTimeline(site.slug, ...ids);
    }
    const refused = await requestRestore(site.slug, original, headers);
    expect(refused.status).toBe(429);
    expect((await refused.json()).error).toBeTruthy();
    await checkTimeline(site.slug, ...ids);
  });

  it("counts a new publication against the next restore", async () => {
    const { site, original, edited } = await revise("RL2");
    const address = { "x-real-ip": "203.0.113.9" };
    limit("1");
    const response = await publish(new Request("http://x/api/v1/artifacts", {
      method: "POST", headers: { "content-type": "application/json", ...address },
      body: JSON.stringify({ mode: "paste", html: page("RL2b", "z") }),
    }));
    expect(response.status).toBe(200);
    const denied = await requestRestore(site.slug, original, { ...address, "x-edit-token": site.editToken });
    expect(denied.status).toBe(429);
    await checkTimeline(site.slug, edited, original);
  });
});

function anonymousHistory(slug: string) {
  const request = new Request("http://localhost/api/v1/artifacts/" + slug + "/versions");
  return history(request, context(slug));
}

it("includes the first publication in public history without credentials", async () => {
  const { site } = await start("P", "x");
  const response = await anonymousHistory(site.slug);
  expect(response.status).toBe(200);
  expect((await response.json()).versions).toHaveLength(1);
});

it("omits site and version details from a private history response", async () => {
  const { site, version } = await start("S", "x");
  await updateSiteVisibility(site.id, "private");
  const response = await anonymousHistory(site.slug);
  expect(response.status).toBe(404);
  const text = await response.text();
  for (const detail of [version.id, site.id, "byteSize"]) expect(text).not.toContain(detail);
});

it("gives a stranger the same status for a private site as a missing one", async () => {
  const { site } = await start("S", "x");
  await updateSiteVisibility(site.id, "private");
  const response = await anonymousHistory(site.slug);
  expect(response.status).not.toBe(403);
  expect(response.status).toBe(404);
  expect(response.status).toBe((await anonymousHistory("nope")).status);
});
