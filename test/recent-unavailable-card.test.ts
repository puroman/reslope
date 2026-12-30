import { createElement as anchor } from "react";
const SiteLink = (props: { href: string }) => anchor("a", props);
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactCard from "@reslope/ui/feed/artifact-card";
import type { SiteSummary } from "@/lib/types";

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
