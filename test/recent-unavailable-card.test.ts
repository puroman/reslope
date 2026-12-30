import { IllustratedCovers } from "./fixtures/illustrated-covers";
import { createElement as anchor } from "react";
const SiteLink = (props: { href: string }) => anchor("a", props);
import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactCard from "@reslope/ui/feed/artifact-card";
import type { SiteSummary } from "@/lib/types";

const preferences = vi.hoisted(() => ({ illustrated: true }));
vi.mock("../packages/ui/feed/cover-preference", () => ({ useIllustratedCovers: () => preferences.illustrated }));

const site: SiteSummary = { slug: "gone", title: "Test artifact", kind: "single", entry: "index.html", versionCount: 1, createdAt: 1, updatedAt: 1 };

it("draws an unavailable entry as its metadata cover with the reason, and no live preview", () => {
  const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink,
    site, unavailable: "No longer available", actions: createElement("button", { type: "button", "data-persist": true }, "Remove"),
  }));
  expect(html).toContain("artifact-cover");
  expect(html).not.toContain("progressive-preview");
  expect(html).toContain("No longer available");
  expect(html).toContain('data-persist=');
});

it("a live card still gets the preview and its hover-only actions", () => {
  const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink,
    site, actions: createElement("button", { type: "button" }, "More"),
  }));
  expect(html).toContain("progressive-preview");
  expect(html).toContain('class="ds-card-actions ');
  expect(html).not.toContain('data-persist=');
});

it("draws a template instead of scheduling a live sandbox when capture is off", () => {
  const illustration = { template: "report" as const, headline: "<script>Peak</script>", facts: ["84%"] };
  const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink, site: { ...site, illustration } }));
  expect(html).toContain('data-cover="report"');
  expect(html).not.toContain("progressive-preview");
  expect(html).not.toContain("<script>");
  expect(html).toContain("84%");
  for (const props of [{ unavailable: "Gone" }, { site: { ...site, illustration, takenDownAt: 1 } }]) {
    const limited = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink, site: { ...site, illustration }, ...props }));
    expect(limited).not.toContain("84%");
  }
});

it("falls back to conventional cards and live previews when illustrated covers are off", () => {
  preferences.illustrated = false;
  try {
    const illustration = { template: "report" as const, facts: ["84%"] };
    const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink, site: { ...site, illustration } }));
    expect(html).toContain("progressive-preview");
    expect(html).not.toContain("84%");
    expect(html).not.toMatch(/\sdata-cover=/);
    const doc = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink, site: { ...site, kind: "document" as const } }));
    expect(doc).toContain("artifact-cover");
    expect(doc).not.toMatch(/\sdata-cover=/);
  } finally { preferences.illustrated = true; }
});

it("renders an untyped artifact, an uploaded deck and two distinct dashboards in the sample sheet", () => {
  const html = renderToStaticMarkup(createElement(IllustratedCovers, {}));
  expect(html).toContain('data-cover="generic"');
  expect(html).toContain('data-cover="deck"');
  expect(html.match(/data-cover="dashboard"/g)).toHaveLength(2);
  expect(html).toContain("Tickets by weekday");
  expect(html).toContain("Tickets by hour");
  expect(html).not.toMatch(/<iframe|<img|<script/);
});

it("uses an illustration only when the plain recent entrance opens the same version", async () => {
  const { recentListing } = await import("../apps/web/src/recent-directory");
  const params = new URLSearchParams();
  const summary = { ...site, kind: "single" as const };
  const shelf = { items: [{ summary, href: "/s/gone", preview: "latest", visitedAt: 1 }], ready: true, remove() {}, clear() {} };
  const listing = recentListing(shelf, params, "en");
  const item = listing.items[0];
  item.illustration = { template: "report", facts: ["17%"] };
  item.thumbnailVersion = "old.p1";
  const recent = () => recentListing(shelf, params, "en", listing).items[0];
  expect(recent().illustration).toEqual(item.illustration);
  item.status = { recommended: { basis: "official", slug: site.slug, versionId: "old" } } as NonNullable<typeof item.status>;
  expect(recent().history?.href).toBe("/s/gone");
  expect(recent().illustration).toBeUndefined();
  expect(recent().thumbnailVersion).toBeUndefined();
});
