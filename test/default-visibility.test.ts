import { expect, it, vi } from "vitest";
import { getSite } from "@/lib/db-sites";
import { createSite, editSite, forkSite } from "@/lib/sites";
import { updateSiteVisibility } from "./fixtures/stored";
import { visibilityDatabase } from "./fixtures/visibility";
import { testAudit } from "./helpers";

visibilityDatabase();
const hosted = "https://hub.example.com", intranet = "https://hub.intranet.example";
function configure(url?: string, setting?: string) {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", setting);
  vi.stubEnv("RESLOPE_PUBLIC_URL", url);
}
const create = async () => (await createSite({ mode: "paste", html: "<title>t</title><body>x</body>" }, {})).site;

it.each([
  [hosted, undefined, "private"], [undefined, undefined, "private"],
  ["https://artifacts.dev.example.net", undefined, "private"], ["http://10.0.0.5:4300", undefined, "private"],
  ["https://hub.corp.local", undefined, "private"], [hosted, "yes-please", "private"], [intranet, "public", "public"],
] as const)("stores the visibility for URL %s and setting %s as %s", async (url, value, expected) => {
  configure(url, value);
  const { id } = await create();
  expect(await getSite(id)).toMatchObject({ visibility: expected });
});

it.each([
  [hosted, undefined, "public", "private"], [intranet, "public", "public", "public"],
  [intranet, "public", "unlisted", "unlisted"], [intranet, "public", "private", "private"],
] as const)("fork on %s with default %s caps a %s source at %s", async (url, setting, visibility, expected) => {
  configure(url, setting);
  const { site } = await createSite({ mode: "paste", html: "<title>源</title><body>x</body>" }, {});
  if ((await getSite(site.id))!.visibility !== visibility) await updateSiteVisibility(site.id, visibility);
  const copy = await forkSite(site.slug, {});
  expect((await getSite(copy!.site.id))?.visibility).toBe(expected);
});

it("keeps an older snapshot private on a public deployment", async () => {
  configure(intranet, "public");
  const { id, slug, currentVersionId: original } = await create();
  await editSite(slug, { content: "<title>Public revision</title>" }, testAudit());
  const latest = (await getSite(id))!;
  expect(latest.visibility).toBe("public");
  const copy = await forkSite(slug, {}, undefined, latest.currentVersionId, undefined, original);
  expect(copy?.site.visibility).toBe("private");
});
