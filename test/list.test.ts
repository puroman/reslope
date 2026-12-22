import { setTimeout as pause } from "node:timers/promises";
import { expect, it } from "vitest";
import { createSite, editSite, listSites } from "@/lib/sites";
import { folderFiles, testAudit } from "./helpers";

it("editing the oldest page moves it ahead of newer publications and updates its count", async () => {
  const alpha = "<html><head><title>Alpha</title></head><body>a</body></html>";
  const gamma = "<html><head><title>Gamma</title></head><body>c</body></html>";
  const { site: first } = await createSite({ mode: "paste", html: alpha });
  await pause(5);
  const { site: folder } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "<title>Beta</title>" }) });
  await pause(5);
  const { site: last } = await createSite({ mode: "paste", html: gamma });

  const slugs = new Set([first.slug, folder.slug, last.slug]);
  const rows = async () => (await listSites()).filter(row => slugs.has(row.slug));
  const initial = await rows();
  expect(initial.map(row => row.title)).toEqual(["Gamma", "Beta", "Alpha"]);
  expect(initial[2]).toMatchObject({ slug: first.slug, kind: "single", entry: "index.html", versionCount: 1 });
  expect(initial[1]).toMatchObject({ slug: folder.slug, kind: "folder" });

  await pause(5);
  const content = "<html><head><title>Alpha</title></head><body>a2</body></html>";
  await editSite(first.slug, { content }, testAudit());
  const updated = await rows();
  expect(updated[0]).toMatchObject({ slug: first.slug, versionCount: 2 });
  expect(updated.map(row => row.slug)).toEqual([first.slug, last.slug, folder.slug]);
});
