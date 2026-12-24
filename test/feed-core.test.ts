import { expect, it } from "vitest";
import { collectionPage, collectionParams } from "../packages/ui/feed/core/collection";
import { coverSource } from "../packages/ui/feed/core/links";
import { metadata, parseRecent, recentHref, recentPreview } from "@reslope/ui/feed/recent";
import type { ArtifactStatus } from "@reslope/contracts/artifact-status";

it("keeps an old shared visit on its exact version for reading, preview and metadata", () => {
  const [entry] = parseRecent('[{"slug":"bird","shareToken":"red/blue","versionId":"a b"}]');
  expect(recentHref(entry)).toBe("/v/red%2Fblue?version=a%20b");
  expect(recentPreview(entry)).toBe("/api/preview/bird?thumb=1&share=red%2Fblue&v=a+b");
  expect(metadata(entry)).toBe("/api/v1/shares/red%2Fblue?view=metadata&version=a+b");
});

it("keeps a recent entrance separate from the recommended version", () => {
  const status = { recommended: { basis: "official", slug: "bird", versionId: "second" } } as ArtifactStatus;
  const site = { slug: "bird", status, thumbnailVersion: "first.p1" };
  const ref = "/s/bird?version=second";
  expect(coverSource(site, ref, "/v/share", "preview")).toEqual({ site, src: "preview", href: "/v/share" });
  expect(coverSource(site, ref).site.thumbnailVersion).toBeUndefined();
  expect(coverSource({ ...site, thumbnailVersion: "second.p2" }, ref).site.thumbnailVersion).toBe("second.p2");
});

it("waits for the authorized collection before clearing a stale folder", () => {
  const params = new URLSearchParams("folder=gone&q=BIRD&from=home");
  const t = (s: string) => s;
  const item = { slug: "a", title: "Birds", updatedAt: 1, folderId: null, comments: false, tenantName: null };
  const data = { state: "ready" as const, items: [item], folders: [{ id: "x", name: "Maps", count: 0 }] };
  expect(collectionPage(null, params, t).reset).toBe(false);
  expect(collectionPage(data, params, t)).toMatchObject({ reset: true, shown: [item] });
  const selected = collectionParams(params, "x", "BIRD");
  expect(collectionPage(data, selected, t).shown).toEqual([]);
  expect(collectionParams(params, "", "").toString()).toBe("from=home");
  expect(params.get("folder")).toBe("gone");
});
