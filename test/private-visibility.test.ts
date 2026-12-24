import { expect, it } from "vitest";
import { canReadSite } from "@/lib/share";
import { getSite, setSiteTakenDown } from "@/lib/db-sites";
import { createSite, getSiteView } from "@/lib/sites";
import type { Visibility } from "@/lib/types";
import * as item from "@/lib/application/site";
import * as sharing from "@/lib/application/sharing";
import { GET as preview } from "@/lib/application/preview-file";
import { POST as fork } from "@/lib/application/fork";
import { GET as exportFile } from "@/lib/application/export";
import { GET as download } from "@/lib/application/download";
import { GET as views } from "@/lib/application/site-views";
import { GET as shares } from "@/lib/application/shares";
import { GET as main } from "@/lib/application/main-sharing";
import { PUT as description } from "@/lib/application/site-description";
import { updateSiteVisibility } from "./fixtures/stored";
import { visibilityDatabase } from "./fixtures/visibility";

visibilityDatabase(true);
const anonOwnerId = "anon_owner_under_test", origin = "https://x";
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
async function artifact(visibility?: Visibility) {
  const { site } = await createSite({ mode: "paste", html: "<title>t</title><body>secret</body>" }, { anonOwnerId });
  if (visibility) await updateSiteVisibility(site.id, visibility);
  return site;
}
function read(path: string, owner = false, method = "GET", data?: object) {
  const headers = new Headers({ "x-forwarded-proto": "https" });
  if (owner) headers.set("cookie", "__Host-reslope_anon=" + anonOwnerId);
  if (owner || method !== "GET") headers.set("origin", origin);
  if (data) headers.set("content-type", "application/json");
  return new Request(origin + path, { method, headers, body: JSON.stringify(data) });
}
const file = (slug: string) => preview(read("/api/preview/" + slug), { params: Promise.resolve({ slug, path: undefined }) });
const path = (slug: string) => "/api/v1/artifacts/" + slug;

it.each([false, true])("setting private visibility with login editing %s", async login => {
  const { id, slug } = await artifact();
  const changes = { visibility: "private", ...(login && { editPolicy: "login" }) };
  const result = await sharing.PUT(read(path(slug) + "/sharing", true, "PUT", changes), params(slug));
  expect(result.status).toBe(login ? 400 : 200);
  expect((await getSite(id))?.visibility).toBe(login ? "public" : "private");
});

it.each(["metadata", "preview", "fork"])("conceals a private artifact at the %s endpoint", async route => {
  const { slug } = await artifact("private");
  const response = route === "preview" ? await file(slug) : route === "fork"
    ? await fork(read(path(slug) + "/fork", false, "POST"), params(slug))
    : await item.GET(read(path(slug)), params(slug));
  expect(response.status).toBe(404);
  if (route === "metadata") expect(JSON.stringify(await response.json())).not.toContain("secret");
  else expect(await response.text()).not.toContain("secret");
});

const management = [
  ["GET", "/views", views, undefined], ["GET", "/sharing", sharing.GET, undefined], ["GET", "/shares", shares, undefined],
  ["GET", "/main-sharing", main, undefined], ["PATCH", "", item.PATCH, { title: "Mine now" }],
  ["DELETE", "", item.DELETE, undefined], ["PUT", "/description", description, { description: "Mine now" }],
] as const;

for (const [method, suffix, handler, data] of management) {
  it(method + " " + (suffix || "site") + " hides private resources and denies unlisted management", async () => {
    const { slug, id } = await artifact("private");
    const visit = (key: string) => {
      const request = read(path(key) + suffix, false, method, data);
      request.headers.set("origin", origin);
      request.headers.set("content-type", "application/json");
      return handler(request, params(key));
    };
    const hidden = await visit(slug), absent = await visit("doesnotexist1");
    expect([hidden.status, absent.status]).toEqual([404, 404]);
    expect(await hidden.json()).toEqual(await absent.json());
    await updateSiteVisibility(id, "unlisted");
    expect((await visit(slug)).status).toBe(403);
    expect((await getSite(id))?.deletedAt).toBeNull();
  });
}

for (const [kind, handler] of [["export", exportFile], ["download", download]] as const) {
  const open = (slug: string, owner = false) => handler(read(path(slug) + "/" + kind, owner), params(slug));
  it(kind + " hides private downloads from strangers but allows the owner and unlisted readers", async () => {
    const { slug, id } = await artifact("private");
    const hidden = await open(slug), absent = await open("doesnotexist1");
    expect([hidden.status, absent.status]).toEqual([404, 404]);
    expect(await hidden.json()).toEqual(await absent.json());
    expect((await open(slug, true)).status).toBe(200);
    await updateSiteVisibility(id, "unlisted");
    expect((await open(slug)).status).toBe(200);
  });
  it(kind + " matches the takedown response, keeps owner access and still hides other private artifacts", async () => {
    const { id, slug } = await artifact();
    await setSiteTakenDown(id, Date.now(), "test");
    const out = await open(slug), metadata = await item.GET(read(path(slug)), params(slug));
    expect([out.status, metadata.status]).toEqual([410, 410]);
    expect(await out.json()).toEqual(await metadata.json());
    expect((await open(slug, true)).status).toBe(200);
    expect((await open((await artifact("private")).slug)).status).toBe(404);
  });
}

it("recognizes the creating browser and returns private source only to it", async () => {
  const { slug } = await artifact("private"), view = (await getSiteView(slug))!;
  for (const owner of [true, false]) expect(await canReadSite(read("/s/" + slug, owner), view.site)).toBe(owner);
  const response = await item.GET(read(path(slug), true), params(slug));
  expect(response.status).toBe(200);
  expect((await response.json()).content).toContain("secret");
});
it("keeps an untouched artifact readable with the test deployment's public default", async () => {
  const { slug } = await artifact();
  expect(await canReadSite(read("/s/" + slug), (await getSiteView(slug))!.site)).toBe(true);
});
it.each(["public", "unlisted"] as const)("allows %s preview but denies a raw file request", async visibility => {
  const { slug, title, kind, currentVersionId } = await artifact(visibility);
  expect(await canReadSite(read("/s/" + slug), (await getSiteView(slug))!.site)).toBe(true);
  const response = await item.GET(read(path(slug)), params(slug));
  expect(response.status).toBe(200);
  const info = await response.json();
  expect(info).toMatchObject({ slug, title, kind, sourceAccess: false, version: { id: currentVersionId } });
  expect(JSON.stringify(info)).not.toContain("secret");
  for (const key of ["content", "files"]) expect(info).not.toHaveProperty(key);
  const denied = await item.GET(read(path(slug) + "?file=index.html"), params(slug));
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({ code: "source_access_required" });
  expect((await file(slug)).status).toBe(200);
});
