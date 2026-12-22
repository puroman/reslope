import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import VersionCell from "@reslope/ui/feed/site-version-cell";
import type { SiteSummary } from "@/lib/types";

function readOnly(overrides: Partial<SiteSummary> = {}) {
  const site: SiteSummary = {
    title: "Report", slug: "report", kind: "single", entry: "index.html", createdAt: 1, updatedAt: 2,
    versionCount: 3, officialVersionNumber: 2, officialVersionId: "version-two", ...overrides,
  };
  const SiteLink = (props: { href: string }) => createElement("a", props);
  const html = renderToStaticMarkup(createElement(VersionCell, { site, canManage: false, request: fetch, SiteLink }));
  expect(html).not.toContain("<button");
  return html;
}

describe("The version column for a reader", () => {
  it("links to the designated second version even though there are three", () => {
    const html = readOnly();
    expect(html).toContain('href="/s/report?version=version-two"');
    expect(html).toContain("Official v2");
    expect(html).toContain("3 versions total");
  });

  it("shows an unlinked label when no version has been designated", () => {
    const html = readOnly({ officialVersionId: null, officialVersionNumber: null });
    expect(html).toContain("No official version");
    expect(html).not.toContain("href=");
  });

  it("quotes a version identifier and uses the singular for a single revision", () => {
    const html = readOnly({ officialVersionId: "spring & summer", officialVersionNumber: 1, versionCount: 1 });
    expect(html).toContain('href="/s/report?version=spring%20%26%20summer"');
    expect(html).toContain("1 version total");
  });
});
