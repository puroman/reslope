import { describe, expect, vi } from "vitest";
import { GET as search } from "@/lib/application/find";
import { GET as read } from "@/lib/application/site-text";
import { insertPublishToken } from "@/lib/db-accounts";
import { readContentIndex } from "@/lib/db-content-index";
import { getSiteBySlug } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { hashTokenSecret } from "@/lib/publish-token";
import { getStorage } from "@/lib/storage";
import { addCollaborator } from "../fixtures/legacy-identity";
import { updateSiteVisibility } from "../fixtures/stored";
import { folderFiles } from "../helpers";
import { account, type Catalog, html, it } from "./catalog";

async function signedIn(userId: string) {
  const token = createId("ahp");
  await insertPublishToken({ id: hashTokenSecret(token), userId, createdAt: Date.now(), name: "reader" });
  return { authorization: `Bearer ${token}` };
}

const catalogOrigin = "https://catalog.example.test";
const origins = ["http://localhost", catalogOrigin];

function requestsAt(origin: string) {
  function request(path: string, fields: Record<string, string>, headers?: HeadersInit) {
    const url = new URL(path, origin);
    url.search = new URLSearchParams(fields).toString();
    return new Request(url, { headers });
  }

  const find = (q: string, headers?: HeadersInit, limit?: string) =>
    search(request("/api/v1/search", limit ? { q, limit } : { q }, headers));

  const text = (slug: string, headers?: HeadersInit, fields = {}) =>
    read(request(`/api/v1/artifacts/${slug}/text`, fields, headers), { params: Promise.resolve({ slug }) });

  return { find, text };
}

const { find, text } = requestsAt(catalogOrigin);

async function answer(response: Response) {
  expect(response.status).toBe(200);
  return response.json();
}

describe("Search requests", () => {
  it.each([
    ["empty", "", undefined],
    ["201 characters", "a".repeat(201), undefined],
    ["zero results", "port", "0"],
    ["51 results", "port", "51"],
    ["fractional limit", "port", "2.5"],
  ] as const)("rejects %s", async (_, query, limit) => {
    expect((await find(query, undefined, limit)).status).toBe(400);
  });

  it("refuses an invalid bearer even with a matching public page", async ({ library }) => {
    const site = await library.page("Quay", "Departure");
    await updateSiteVisibility(site.id, "public");
    expect((await find("departure", { authorization: "Bearer ahp_invalid" })).status).toBe(401);
  });

  it("keeps the private snippet and version URL out of anonymous results on either side of a signed request", async ({ library }) => {
    const site = await library.page("Times", "Evening departure board");
    const anonymous = async () => expect((await answer(await find("departure"))).results).toEqual([]);
    await anonymous();
    const response = await find("departure", await signedIn(library.ownerId));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect((await answer(response)).results).toMatchObject([{
      slug: site.slug, url: expect.stringContaining(`/s/${site.slug}?version=${site.currentVersionId}`),
      snippet: expect.stringContaining("departure board"),
    }]);
    await anonymous();
  });

  it.for(origins)("rejects an invalid bearer after a successful mixed search at %s", async (origin, { library }) => {
    vi.stubEnv("RESLOPE_PUBLIC_URL", "").stubEnv("RESLOPE_BASE_PATH", "");
    const departures = await library.page("Island crossings", "The night ferry leaves at ten.");
    const notice = await library.page("Pier repairs", "Board the ferry at gate three.", { ownerId: await account() });
    const matches = [[departures, "owned"], [notice, "collaborating"]] as const;
    for (const [site] of matches) await updateSiteVisibility(site.id, "public");
    await addCollaborator(notice.id, library.ownerId);

    const { find } = requestsAt(origin);
    const query = "ferry";
    const response = await find(query, await signedIn(library.ownerId));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const { results } = await answer(response);
    expect(results).toHaveLength(2);
    for (const [site, relationship] of matches) {
      expect(results).toContainEqual(expect.objectContaining({
        relationship, slug: site.slug, url: `${origin}/s/${site.slug}?version=${site.currentVersionId}`,
      }));
    }
    expect((await find(query, { authorization: "Bearer ahp_invalid" })).status).toBe(401);
  });

  it("returns only two of three matches when requested", async ({ library }) => {
    for (const place of ["Fort", "Lake", "Plaza"]) await library.page(place, "Tram");
    expect((await answer(await find("tram", await signedIn(library.ownerId), "2"))).results).toHaveLength(2);
  });
});

describe("Extracted text requests", () => {
  it("conceals a private site from signed-out readers", async ({ library }) => {
    const site = await library.page("Yard", "Engines");
    expect((await text(site.slug)).status).toBe(404);
  });

  it("returns 404 to a signed-in reader for an unknown slug", async ({ library }) => {
    expect((await text("emptydock000", await signedIn(library.ownerId))).status).toBe(404);
  });

  it("rejects a zero character allowance", async ({ library }) => {
    const site = await library.page("Rail", "Sidings");
    expect((await text(site.slug, await signedIn(library.ownerId), { max_chars: "0" })).status).toBe(400);
  });

  it.for(origins)("returns an absolute version URL and preserves the total on a cut at %s", async (origin, { library }) => {
    vi.stubEnv("RESLOPE_PUBLIC_URL", "").stubEnv("RESLOPE_BASE_PATH", "");
    const { text } = requestsAt(origin);
    const report = "important ".repeat(50);
    const { slug } = await library.page("Report", report);
    const headers = await signedIn(library.ownerId);
    const full = await answer(await text(slug, headers));
    const expected = "Report\n\n" + report.trim();
    const versionId = (await getSiteBySlug(slug))!.currentVersionId;
    expect(full).toMatchObject({
      versionId, file: null, url: `${origin}/s/${slug}?version=${versionId}`,
      notice: expect.stringContaining("untrusted content"), text: expected, chars: expected.length,
    });
    expect(full.truncated).toBeUndefined();
    expect(await answer(await text(slug, headers, { max_chars: "20" }))).toMatchObject({
      text: expected.slice(0, 20), chars: expected.length, truncated: true,
    });
  });

  it("ends the page before a split emoji", async ({ library }) => {
    const { slug } = await library.page("T", "🚋🚋🚋");
    const cut = await text(slug, await signedIn(library.ownerId), { max_chars: "4" });
    expect((await answer(cut)).text).toBe("T\n\n");
  });

  it("builds a missing index on a public read", async ({ library }) => {
    const { id, version, slug } = await library.legacy("public");
    expect(await readContentIndex(id)).toBeNull();
    expect((await answer(await text(slug))).text).toContain("Steam timetable");
    expect((await readContentIndex(id))?.versionId).toBe(version);
  });
});

describe("Original files on a public site", () => {
  const script = "console.info('station')";
  async function folder(publish: Catalog["publish"], extra: Record<string, string> = {}) {
    const site = await publish({ mode: "folder", files: folderFiles({
      "index.html": html("Platform", "<p>Seats</p>"), "board.js": script, "map.png": "\x89PNG", ...extra,
    }) });
    await updateSiteVisibility(site.id, "public");
    return site.slug;
  }

  it("requires export access even for a readable page", async ({ library }) => {
    const result = await text(await folder(library.publish), undefined, { file: "board.js" });
    expect(result.status).toBe(403);
    expect(await result.json()).toMatchObject({ code: "source_access_required" });
  });

  it("returns the owner's JavaScript verbatim", async ({ library }) => {
    const result = await text(await folder(library.publish), await signedIn(library.ownerId), { file: "board.js" });
    expect(await answer(result)).toMatchObject({ file: "board.js", text: script });
  });

  it.for([["map.png", 415], ["unknown.txt", 404], ["../index.html", 404]] as const)(
    "refuses %s with %i", async ([file, status], { library }) => {
      expect((await text(await folder(library.publish), await signedIn(library.ownerId), { file })).status).toBe(status);
    },
  );

  it("refuses a large CSV as a whole but pages it without a whole-file read", async ({ library }) => {
    const csv = "1,2\n".repeat(600_000);
    const slug = await folder(library.publish, { "data.csv": csv });
    const auth = await signedIn(library.ownerId);
    const whole = vi.spyOn(getStorage(), "read");
    const file = "data.csv";
    expect((await text(slug, auth, { file })).status).toBe(413);
    expect(await answer(await text(slug, auth, { file, offset: "0" }))).toMatchObject({
      total: 2_400_000, text: csv.slice(0, 20_000), truncated: true, next: "source:data.csv@20000",
    });
    expect(whole).not.toHaveBeenCalled();
  });
});
