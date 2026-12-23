import { createElement as anchor } from "react";
const SiteLink = (props: { href: string }) => anchor("a", props);
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactCard from "@reslope/ui/feed/artifact-card";
import { Checkbox } from "@reslope/ui/design";
import type { SiteSummary } from "@/lib/types";

const site: SiteSummary = { slug: "gone", title: "Test artifact", kind: "single", entry: "index.html", versionCount: 1, createdAt: 1, updatedAt: 1 };

it("draws an unavailable entry as its metadata cover with the reason, and no live preview", () => {
  const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink,
    site, unavailable: "No longer available", actions: createElement("button", { type: "button", "data-persist": true }, "Remove"),
  }));
  expect(html).toContain("artifact-cover");
  expect(html).not.toContain("progressive-preview");
  expect(html).toContain("No longer available");
  expect(html).not.toContain("Pin artifact");
  expect(html).toContain('data-persist=');
});

it("a live card still gets the preview and its hover-only actions", () => {
  const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink,
    site, onTogglePin: () => {}, actions: createElement("button", { type: "button" }, "More"),
  }));
  expect(html).toContain("progressive-preview");
  expect(html).toContain("Pin artifact");
  expect(html).toContain('class="ds-card-actions ');
  expect(html).not.toContain('data-persist=');
});

it.each([false, true])("keeps only the checkbox over the preview in selection mode (selected=%s)", selected => {
  const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink,
    site: { ...site, dataUpdatedAt: Date.now() }, selected, pinned: true,
    leading: createElement("label", { className: "lib-pick" }, createElement(Checkbox, { "aria-label": "Select Test artifact", checked: selected, onChange: () => {} })),
    onTogglePin: () => {}, onShare: () => {}, actions: createElement("button", { type: "button" }, "More"),
  }));
  expect(html).toContain('class="ds-checkbox"');
  expect(html).toContain('aria-label="Select Test artifact"');
  expect(html).not.toContain("lib-data-freshness");
  expect(html).not.toContain("ds-card-actions");
  expect(html).not.toContain("Unpin artifact");
});
