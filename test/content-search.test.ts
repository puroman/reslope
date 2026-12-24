import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_RETRIEVAL_BUDGETS, parseLocator, type FindAnswer, type ReadAnswer } from "@reslope/contracts/retrieval";
import { GET as SEARCH } from "@/lib/application/find";
import { GET as TEXT } from "@/lib/application/site-text";
import { GET as GREP } from "@/lib/application/find-in-files";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { readContentIndex } from "@/lib/db-content-index";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { flushAfterResponseForTests, withAfterResponse } from "@/lib/deferred-work";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { createSite, editSite } from "@/lib/sites";
import { searchSites } from "@/lib/lookup";
import { hashToken } from "@/lib/share";
import { folderFiles, testAudit } from "./helpers";

const base = "https://search.example.test";
const sites: string[] = [];
afterEach(async () => {
  await flushAfterResponseForTests();
  for (const id of sites.splice(0)) await rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
  await closeDbForTests();
  __resetRateLimitForTests();
  vi.unstubAllEnvs();
});

async function make(files: Record<string, string>, title = "Synthetic search artifact", ownerId?: string) {
  const result = await createSite({ mode: "folder", title, files: folderFiles(files) }, { ownerId });
  sites.push(result.site.id);
  await flushAfterResponseForTests();
  return result;
}

it("ranks all-term coverage across files, then quoted phrases, then weighted passages", async () => {
  const partial = await make({ "index.html": "<p>orchard</p>" }, "Orchard");
  const spread = await make({ "index.html": "<p>orchard</p>", "other.txt": "meteor" });
  const phrase = await make({ "index.html": "<p>orchard meteor</p>" });
  const title = await make({ "index.html": "<p>Unrelated prose</p>" }, "Orchard meteor");
  const response = await SEARCH(new Request(base + "/api/v1/search?q=%22orchard%20meteor%22"));
  expect(response.status).toBe(200);
  const answer: FindAnswer & { results: { snippet: string }[] } = await response.json();
  expect(answer.results.map(hit => hit.slug)).toEqual([title.site.slug, phrase.site.slug, spread.site.slug, partial.site.slug]);
  expect(answer.results[2].matches.map(match => match.file).sort()).toEqual(["index.html", "other.txt"]);
  expect(answer.results[3]).toMatchObject({ matched: "partial", missing: ["meteor"] });
  expect(answer.results[0]).toMatchObject({ versionId: title.version.id, matched: "all", matches: [{ source: "meta", snippet: "Orchard meteor" }] });
  for (const result of answer.results) {
    expect(new URL(result.url).searchParams.get("version")).toBe(result.versionId);
    expect(result.snippet).toBe(result.matches[0].snippet);
  }
  expect(JSON.stringify(answer).length).toBeLessThanOrEqual(DEFAULT_RETRIEVAL_BUDGETS.findChars);

  const first: FindAnswer = await (await SEARCH(new Request(base + "/api/v1/search?q=orchard%20meteor&limit=2&passages=0"))).json();
  expect(first.results).toHaveLength(2);
  expect(first.results.every(hit => hit.matches.length === 0)).toBe(true);
  expect(first).toMatchObject({ omitted: 2, next: expect.any(String) });
  const next: FindAnswer = await (await SEARCH(new Request(base + "/api/v1/search?q=orchard%20meteor&limit=2&passages=0&cursor=" + first.next))).json();
  expect(next.results).toHaveLength(2);
  expect(new Set([...first.results, ...next.results].map(hit => hit.slug)).size).toBe(4);
});

it("finds titles after files exhaust the artifact text budget", async () => {
  vi.stubEnv("RESLOPE_RETRIEVAL_ARTIFACT_CHARS", "32");
  const { site } = await make({ "index.html": "<p>" + "filler ".repeat(40) + "</p>" }, "Budgeted nightingale");
  const results = await searchSites(undefined, "nightingale", 10);
  expect(results).toMatchObject([{ slug: site.slug, matched: "all", matches: [{ source: "meta" }] }]);
});

it("applies reader-source policy to discoverability, extracted reads and grep while keeping original-file admission", async () => {
  const owner = await upsertUser({ authProvider: "test", providerSubject: "ranked-source-owner", email: "ranked-source@example.test", emailVerified: true });
  const { site } = await make({ "index.html": "<p>Open visible flame</p>", "notes.js": "Scriptlike hidden sapphire" }, undefined, owner.id);
  expect((await readContentIndex(site.id))?.files.find(file => file.path === "notes.js")?.gate).toBe("source");
  const ctx = { params: Promise.resolve({ slug: site.slug }) };
  const root = base + "/api/v1/artifacts/" + site.slug;
  const open = await searchSites(undefined, "sapphire", 10);
  expect(open).toHaveLength(1);
  const at = open[0].matches![0].at;
  const read = () => TEXT(new Request(root + "/text?at=" + encodeURIComponent(at)), ctx);
  const grep = () => GREP(new Request(root + "/grep?q=sapphire"), ctx);
  expect((await (await read()).json()).text).toBe("Scriptlike hidden sapphire");
  expect((await (await grep()).json()).matches[0]).toMatchObject({ file: "notes.js", match: "sapphire" });
  expect((await TEXT(new Request(root + "/text?file=notes.js"), ctx)).status).toBe(403);

  vi.stubEnv("RESLOPE_RETRIEVAL_SEARCH_SOURCE_FILES", "off");
  expect(await searchSites(undefined, "sapphire", 10)).toEqual([]);
  expect(await searchSites({ userId: owner.id }, "sapphire", 10)).toHaveLength(1);
  expect((await read()).status).toBe(404);
  expect((await (await grep()).json()).matches).toEqual([]);
  const whole: ReadAnswer = await (await TEXT(new Request(root + "/text"), ctx)).json();
  expect(whole.text).toContain("visible flame");
  expect(whole.outline!.some(row => row.file === "notes.js")).toBe(false);
});

it("never returns a stale snapshot a public reader cannot open and marks it for authorized history readers", async () => {
  const owner = await upsertUser({ authProvider: "test", providerSubject: "ranked-stale-owner", email: "ranked-stale@example.test", emailVerified: true });
  const { site, version } = await make({ "index.html": "<p>Obsolete woodpecker</p>" }, undefined, owner.id);
  const queued: (() => void)[] = [];
  await withAfterResponse(run => queued.push(run), () => editSite(site.slug, { path: "index.html", content: "<p>Fresh revision</p>" }, testAudit()));
  try {
    expect((await readContentIndex(site.id))?.versionId).toBe(version.id);
    expect(await searchSites(undefined, "woodpecker", 10)).toEqual([]);
    expect((await searchSites({ userId: owner.id }, "woodpecker", 10))[0]).toMatchObject({
      stale: true, versionId: version.id, matches: [{ file: "index.html", snippet: "Obsolete woodpecker" }],
    });
  } finally {
    queued.forEach(run => run());
    await flushAfterResponseForTests();
  }
});

it("locates late passages, returns changed on a revised file, and excludes text cut by the artifact cap", async () => {
  vi.stubEnv("RESLOPE_RETRIEVAL_ARTIFACT_CHARS", "500");
  const { site } = await make({ "index.html": "<p>" + "some filler ".repeat(25) + "citrine forecast</p>", "notes.txt": "Notes " + "x ".repeat(150) + " clippedneedle" });
  expect(await searchSites(undefined, "clippedneedle", 10)).toEqual([]);
  const [found] = await searchSites(undefined, "citrine forecast", 10);
  const loc = found.matches![0];
  const at = parseLocator(loc.at);
  expect(at).toMatchObject({ scope: "text", kind: "file", path: "index.html" });
  const ctx = { params: Promise.resolve({ slug: site.slug }) };
  const read = () => TEXT(new Request(base + "/api/v1/artifacts/" + site.slug + "/text?at=" + encodeURIComponent(loc.at)), ctx);
  expect((await (await read()).json()).text).toContain("citrine forecast");
  await editSite(site.slug, { path: "index.html", content: "<p>" + "some filler ".repeat(25) + "opal forecast</p>" }, testAudit());
  await flushAfterResponseForTests();
  expect(await (await read()).json()).toMatchObject({ changed: true, text: expect.stringContaining("opal forecast") });
});

it("admits a private fixed share for text without listing it through find", async () => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  const { site, version } = await make({ "index.html": "<p>Restricted fjord fixture</p>" });
  const token = createId("share");
  await createShare({
    id: createId("link"), siteId: site.id, tokenHash: hashToken(token), policy: "public", mode: "view",
    versionId: version.id, expiresAt: null, passcodeHash: null, label: null, createdBy: null, createdAnonId: null,
  });
  const headers = { "x-artifact-share": token };
  const url = base + "/api/v1/artifacts/" + site.slug + "/text";
  const read = await TEXT(new Request(url, { headers }), { params: Promise.resolve({ slug: site.slug }) });
  expect(read.status).toBe(200);
  expect((await read.json()).text).toContain("Restricted fjord fixture");
  const search = await SEARCH(new Request(base + "/api/v1/search?q=fjord", { headers }));
  expect(search.status).toBe(200);
  expect((await search.json()).results).toEqual([]);
});

it("maps indexed escape sequences back to their stored passage and locator", async () => {
  const script = String.raw`const filler = "${"padding ".repeat(80)}"; const label = "caf\u00e9 mar&#x62;le";`;
  const { site } = await make({ "index.html": "<p>Fixture entry</p>", "label.js": script });
  const [hit] = await searchSites(undefined, "café marble", 10);
  expect(hit.matched).toBe("all");
  const [match] = hit.matches!;
  expect(match.file).toBe("label.js");
  expect(match.snippet).toContain(String.raw`caf\u00e9 mar&#x62;le`);
  const response = await TEXT(new Request(base + "/api/v1/artifacts/" + site.slug + "/text?at=" + encodeURIComponent(match.at)),
    { params: Promise.resolve({ slug: site.slug }) });
  expect(response.status).toBe(200);
  expect((await response.json()).text).toBe(match.snippet);
});
