import "./site-text/extraction";
import "./site-text/requests";
import { describe, expect, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { getContentTextBody, readContentIndex } from "@/lib/db-content-index";
import { getSite, getVersion, setSiteTakenDown } from "@/lib/db-sites";
import { drainAfterResponseWork, withAfterResponse } from "@/lib/deferred-work";
import { searchSites } from "@/lib/lookup";
import { extractedFiles, maintainContentIndex } from "@/lib/retrieval/content-index";
import { tokenize } from "@/lib/retrieval/tokens";
import { deleteSite, editSite, forkSite, listVersions, renameSite, rollbackTo } from "@/lib/sites";
import { getStorage } from "@/lib/storage";
import { addCollaborator } from "./fixtures/legacy-identity";
import { updateSiteVisibility } from "./fixtures/stored";
import { minimalPdf, testAudit } from "./helpers";
import { setCurrentVersion } from "./publication-fixtures";
import { account, html, it } from "./site-text/catalog";

const replace = (slug: string, body: string) => editSite(slug, { content: html("Log", `<p>${body}</p>`) }, testAudit());
const maintain = () => maintainContentIndex({ limit: 5 });
const indexed = async (id: string, kind: "meta" | "file" = "file") =>
  (await readContentIndex(id))!.files.find(part => part.kind === kind)!;

// Run the competing write once the extractor has a file list but before it can store the result.
function duringExtraction(write: () => Promise<void>) {
  const disk = getStorage();
  const list = disk.list.bind(disk);
  return vi.spyOn(disk, "list").mockImplementationOnce(async (site, version) => {
    const paths = await list(site, version);
    await write();
    return paths;
  });
}

describe("Publication history", () => {
  it("indexes an edit, carries it into a fork and restores the uploaded terms on rollback", async ({ library }) => {
    const { ownerId, slugs } = library;
    const { slug } = await library.page("Log", "Freight to the coast");
    expect(await slugs("coast freight")).toEqual([slug]);
    await replace(slug, "Passengers to the hills");
    await drainAfterResponseWork();
    expect(await slugs("freight")).toEqual([]);
    expect(await slugs("hills")).toEqual([slug]);

    await renameSite(slug, "Rail services");
    await drainAfterResponseWork();
    const copy = await forkSite(slug, { ownerId });
    library.ids.add(copy!.site.id);
    await drainAfterResponseWork();
    expect((await slugs("hills")).sort()).toEqual([slug, copy!.site.slug].sort());
    const original = (await listVersions(slug))!.find(v => v.source === "upload")!;
    await rollbackTo(slug, original.id);
    await drainAfterResponseWork();
    expect(await slugs("coast")).toEqual([slug]);
    expect(await slugs("hills")).toEqual([copy!.site.slug]);
  });

  it("combines the new title with the edited body without replacing file metadata", async ({ library }) => {
    const { id, slug } = await library.page("Log", "First trip");
    await replace(slug, "Second trip");
    await drainAfterResponseWork();
    const receipt = await indexed(id);
    await renameSite(slug, "Spring schedule");
    await drainAfterResponseWork();
    expect(await library.slugs("spring")).toEqual([slug]);
    expect(await library.find("second spring")).toMatchObject([{ slug, matched: "all" }]);
    expect(await indexed(id)).toEqual(receipt);
  });

  it.for(["during extraction", "before extraction"])("keeps the newer edit made %s", async (when, { library }) => {
    const { id, slug } = await library.page("Log", "Original");
    const newer = async () => { await replace(slug, "Express"); };
    if (when === "during extraction") {
      duringExtraction(newer);
      await replace(slug, "Local");
    } else {
      const pending: Array<() => void> = [];
      await withAfterResponse(run => pending.push(run), () => replace(slug, "Local"));
      expect(pending.length).toBeGreaterThan(0);
      await newer();
      await drainAfterResponseWork();
      expect(await library.slugs("express")).toEqual([slug]);
      for (const run of pending) run();
    }
    await drainAfterResponseWork();
    expect((await readContentIndex(id))?.versionId).toBe((await getSite(id))!.currentVersionId);
    expect(await library.slugs("express")).toEqual([slug]);
    expect(await library.slugs("local")).toEqual([]);
  });

  it("delivers a requested older body while the index advances to the competing edit", async ({ library }) => {
    const site = await library.page("Log", "Monday service");
    const version = (await getVersion(site.currentVersionId))!;
    await rbacQuery("DELETE FROM site_index WHERE site_id=$1", [site.id]);
    duringExtraction(async () => { await replace(site.slug, "Tuesday service"); });
    const snapshot = await extractedFiles(site, version, true);
    expect(snapshot.find(part => part.kind === "file")?.body).toContain("Monday service");
    await drainAfterResponseWork();
    expect((await readContentIndex(site.id))?.versionId).toBe((await getSite(site.id))!.currentVersionId);
    expect(await getContentTextBody((await indexed(site.id)).hash)).toContain("Tuesday service");
  });

  it("joins a concurrent rename to the pending body", async ({ library }) => {
    const { id, slug } = await library.publish({ mode: "paste", title: "Autumn service", html: html("Log", "Before") });
    duringExtraction(async () => { await renameSite(slug, "Winter service"); });
    await replace(slug, "Amended");
    await drainAfterResponseWork();
    expect(await getContentTextBody((await indexed(id, "meta")).hash)).toBe("Winter service");
    expect(await library.slugs("winter service amended")).toEqual([slug]);
    expect(await library.slugs("autumn")).toEqual([]);
  });
});

describe("Index maintenance", () => {
  it("indexes the PDF body on upload", async ({ library }) => {
    const site = await library.publish({ mode: "file", filename: "trips.pdf", bytes: minimalPdf("Railway station atlas") });
    expect(await library.slugs("railway atlas")).toEqual([site.slug]);
  });

  it.for(["reader", "worker"])("repairs a stale PDF entry once via the %s", async (path, { library }) => {
    const site = await library.publish({ mode: "file", filename: "stops.pdf", bytes: minimalPdf("Coastal tram stops") });
    await rbacQuery("UPDATE site_index SET extractor_version=0 WHERE site_id=$1", [site.id]);
    if (path === "worker") {
      expect(await maintain()).toMatchObject({ indexed: 1, remaining: 0 });
    } else {
      const parts = await extractedFiles((await getSite(site.id))!, (await getVersion(site.currentVersionId))!, true);
      expect(parts.find(part => part.kind === "file")?.body).toContain("Coastal tram stops");
    }
    expect(await library.slugs("coastal tram")).toEqual([site.slug]);
    expect(await maintain()).toMatchObject({ indexed: 0, remaining: 0 });
  });

  it("backfills an unindexed private site exactly once", async ({ library }) => {
    const { slug } = await library.legacy("private");
    expect(await library.find("steam")).toEqual([]);
    expect(await maintain()).toMatchObject({ indexed: 1, failed: 0, remaining: 0 });
    expect(await library.slugs("steam")).toEqual([slug]);
    expect(await maintain()).toMatchObject({ indexed: 0, remaining: 0 });
  });

  it("counts unavailable storage as a failure and leaves the index absent", async ({ library }) => {
    const { id } = await library.legacy("private", true);
    expect(await maintain()).toMatchObject({ indexed: 0, failed: 1, remaining: 1 });
    expect(await readContentIndex(id)).toBeNull();
  });

  it("skips a mismatched current version once and keeps it in the backlog", async ({ library }) => {
    const left = await library.page("Left", "Trains");
    const right = await library.page("Right", "Boats");
    await setCurrentVersion(left.id, right.currentVersionId);
    expect(await maintainContentIndex({ limit: 5, budgetMs: 5_000 })).toMatchObject({
      indexed: 0, skipped: 1, failed: 0, remaining: 1,
    });
  });
});

describe("Discovery", () => {
  it("orders full matches before partial ones and title hits before body hits", async ({ library }) => {
    const body = await library.page("旅行记录", "本次海港之行。");
    const title = await library.page("海港介绍", "海港地图");
    expect(await library.find("海港")).toMatchObject([
      { slug: title.slug }, { slug: body.slug, snippet: expect.stringContaining("海港之行") },
    ]);
    expect(await library.find("海港 记录")).toMatchObject([
      { slug: body.slug, matched: "all" }, { slug: title.slug, matched: "partial" },
    ]);
  });

  it("matches an interior character alone and together with a word", async ({ library }) => {
    const { slug } = await library.page("出发", "今天乘车旅行");
    expect(await library.slugs("天")).toEqual([slug]);
    expect(await library.slugs("天 旅行")).toEqual([slug]);
    expect(await library.slugs("水")).toEqual([]);
  });

  it("indexes a table with 75,000 different names", async ({ library }) => {
    const name = (n: number) => String.fromCodePoint(...[1, 60, 3600].map(step => 0x5100 + Math.floor(n / step) % 60));
    const rows = Array.from({ length: 75_000 }, (_, n) => `<tr><td>${name(n)}</td></tr>`);
    const site = await library.publish({ mode: "paste", html: html("Register", `<table>${rows.join("")}</table>`) });
    expect((await readContentIndex(site.id))?.versionId).toBe(site.currentVersionId);
    expect((await indexed(site.id)).chars).toBeGreaterThan(200_000);
    expect(await library.slugs(name(0))).toEqual([site.slug]);
    expect(await library.slugs("register")).toEqual([site.slug]);
    expect(await maintain()).toMatchObject({ indexed: 0, failed: 0, skipped: 0, remaining: 0 });
  });

  it("finds the closing sentence after 299,000 characters and over 30,000 distinct terms", async ({ library }) => {
    // Each row is a continuous run of all pairs starting with one character.
    const alphabet = Array.from({ length: 180 }, (_, i) => String.fromCodePoint(0x6000 + i));
    const rows = alphabet.map(first => alphabet.map(second => first + second).join(""));
    const passage = rows.join("。").repeat(5).slice(0, 299_000);
    expect(new Set(tokenize(passage)).size).toBeGreaterThan(30_000);
    const site = await library.page("列车日志", passage + "。最后一班列车在傍晚时分抵达了海边终点站。");
    expect(await library.slugs("海边终点站")).toEqual([site.slug]);
  });

  it("limits matches to public sites plus the viewer's own and shared sites", async ({ library }) => {
    const editor = await account(), publisher = await account();
    const mine = await library.page("Plan", "Jetty");
    const guest = await library.page("Sketch", "Jetty", { anonOwnerId: "visitor" });
    const shared = await library.page("Map", "Jetty", { ownerId: publisher });
    await updateSiteVisibility(shared.id, "public");
    await addCollaborator(mine.id, editor);
    const visible = async (viewer?: Parameters<typeof searchSites>[0]) =>
      (await searchSites(viewer, "jetty", 10)).map(hit => hit.slug).sort();
    expect(await visible()).toEqual([shared.slug]);
    expect(await visible({ userId: library.ownerId })).toEqual([shared.slug, mine.slug].sort());
    expect(await visible({ userId: editor })).toEqual([shared.slug, mine.slug].sort());
    expect(await visible({ anonId: "visitor" })).toEqual([shared.slug, guest.slug].sort());
    expect(await visible({ userId: publisher })).toEqual([shared.slug]);

    await setSiteTakenDown(shared.id, Date.now(), "removed");
    expect(await visible()).toEqual([]);
    expect(await library.find("jetty", { userId: publisher })).toMatchObject([{ slug: shared.slug, takenDownAt: expect.any(Number) }]);
    await deleteSite(mine.slug);
    expect(await visible({ userId: library.ownerId })).toEqual([]);
  });

  it("reports ownership and collaboration independently of public visibility", async ({ library }) => {
    const mine = await library.page("Terminal one", "Terminal");
    const theirs = await library.page("Terminal two", "Terminal", { ownerId: await account() });
    for (const site of [mine, theirs]) await updateSiteVisibility(site.id, "public");
    const labels = async () => Object.fromEntries((await library.find("terminal")).map(hit => [hit.slug, [hit.relationship, hit.visibility]]));
    expect(await labels()).toEqual({ [mine.slug]: ["owned", "public"], [theirs.slug]: ["public", "public"] });
    expect((await searchSites(undefined, "terminal", 10)).map(hit => hit.relationship)).toEqual(["public", "public"]);
    await addCollaborator(theirs.id, library.ownerId);
    expect((await labels())[theirs.slug]).toEqual(["collaborating", "public"]);
  });
});
