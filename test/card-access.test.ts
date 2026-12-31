import { createElement as anchor } from "react";
const SiteLink = (props: { href: string }) => anchor("a", props);
import { afterEach, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { insertSiteWithVersion } from "@/lib/publication-service";
import { readDirectory } from "@/lib/browse-service";
import { parseDirectoryQuery } from "@/lib/directory-query";
import { accessFromAudience, cardAccess, tableAccessLabel } from "@reslope/ui/feed/card-access";
import ArtifactCard, { AccessBadge } from "@reslope/ui/feed/artifact-card";
import type { SiteSummary } from "@/lib/types";

afterEach(closeDbForTests);

it("maps every stored audience to a distinct card level", () => {
  expect(accessFromAudience("private", false)).toBe("private");
  expect(accessFromAudience("tenant", true)).toBe("team");
  expect(accessFromAudience("login", false)).toBe("team");
  expect(accessFromAudience("login", true)).toBe("signed_in");
  expect(accessFromAudience("anyone", false)).toBe("link");
  expect(accessFromAudience("public", false)).toBe("public");
  expect(accessFromAudience("passcode", false)).toBe("passcode");
});

it("labels from visibility only when it is unambiguous", () => {
  expect(cardAccess({ visibility: "public" })).toBe("public");
  expect(cardAccess({ visibility: "unlisted" })).toBe("link");
  expect(cardAccess({ visibility: "private" })).toBeUndefined();
  expect(cardAccess({})).toBeUndefined();
  expect(cardAccess({ access: "team", visibility: "private" })).toBe("team");
});

it("labels a table row from its card level when the row has no owner-only audience", () => {
  const t = (key: string) => key;
  const label = (audience: string) => `audience:${audience}`;
  expect(tableAccessLabel({ visibility: "private", access: "team" }, t, label)).toBe("Team");
  expect(tableAccessLabel({ visibility: "private", access: "signed_in" }, t, label)).toBe("Signed-in only");
  expect(tableAccessLabel({ visibility: "private", access: "private" }, t, label)).toBe("Private");
  expect(tableAccessLabel({ visibility: "private", access: "team", audience: "login" }, t, label)).toBe("audience:login");
  expect(tableAccessLabel({ visibility: "private", audience: "private" }, t, label)).toBe("Private");
  expect(tableAccessLabel({ visibility: "public" }, t, label)).toBe("Public");
  expect(tableAccessLabel({ visibility: "private" }, t, label)).toBe("");
});

it("renders an icon whose label is the hover tooltip and the accessible name, and nothing when unknown", () => {
  const html = renderToStaticMarkup(createElement(AccessBadge, { site: { access: "private" } }));
  expect(html).toContain('data-access="private"');
  expect(html).toContain('role="img"');
  expect(html).toContain('aria-label="Access: Private"');
  expect(html).toContain('title="Access: Private"');
  expect(html).toContain('data-label="Private"');
  expect(html).toContain("<svg");
  expect(html.replace(/<[^>]+>/g, "")).toBe("");
  expect(renderToStaticMarkup(createElement(AccessBadge, { site: { access: "public" } }))).toContain("lib-access is-public");
  expect(renderToStaticMarkup(createElement(AccessBadge, { site: { access: "signed_in" } }))).toContain('aria-label="Access: Signed-in only"');
  expect(renderToStaticMarkup(createElement(AccessBadge, { site: { visibility: "private" } }))).toBe("");
});

it("says who can open a card, whose it is, when it changed, and one word for its state", () => {
  const site = { slug: "q3", title: "Q3", kind: "single", visibility: "private", access: "team", updatedAt: Date.now() - 2 * 3600_000, createdAt: 1, relationship: "owned" } as unknown as SiteSummary;
  const caption = (more: object) => {
    const html = renderToStaticMarkup(createElement(ArtifactCard, { SiteLink, site: { ...site, ...more } }));
    return html.slice(html.indexOf('class="ds-card-meta '));
  };
  const words = (more: object) => caption(more).replace(/^[^>]*>/, "").replace(/<[^>]+>/g, "|").split("|").filter(Boolean);
  expect(caption({}).indexOf("lib-access is-team")).toBeGreaterThan(-1);
  expect(caption({}).indexOf("lib-access")).toBeLessThan(caption({}).indexOf(">You<"));
  expect(words({})).toEqual(["You", " · ", "2 hours ago", "2h"]);
  expect(words({ relationship: undefined, authorName: "Alice" }).slice(0, 3)).toEqual(["Alice", " · ", "2 hours ago"]);
  expect(caption({ access: undefined })).not.toContain("lib-access");
  const status = (more: object) => ({ status: { lifecycle: { state: "active" }, official: null, draft: false, ...more } });
  for (const [more, word] of [[status({}), undefined], [status({ draft: true }), "Draft"], [status({ official: {} }), "Official"], [status({ official: {}, lifecycle: { state: "retired" } }), "Retired"],
    [status({ lifecycle: { state: "superseded" } }), "Superseded"], [{ takenDownAt: 1 }, "Taken down"]] as const) expect(words(more)[4]).toBe(word);
});

it("gives each feed row its access level", async () => {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("badge") });
  const make = async (title: string, visibility: "private" | "public" | "unlisted") => {
    const id = createId("s");
    await insertSiteWithVersion(
      { id, slug: id, title, kind: "single", editToken: "secret", ownerId: user.id, visibility },
      { id: createId("v"), siteId: id, entry: "index.html", source: "upload", fileCount: 1, byteSize: 1 },
    );
    return id;
  };
  const priv = await make("Private one", "private");
  const pub = await make("Public one", "public");
  const link = await make("Link one", "unlisted");
  const team = await make("Team one", "private");
  await rbacQuery(
    "INSERT INTO site_sharing_state (site_id,owner_id,audience,comments,source,updated_at) VALUES ($1,$2,'login',1,'manual',$3)",
    [team, user.id, Date.now()],
  );
  const { sites } = await readDirectory({ userId: user.id }, parseDirectoryQuery(new URLSearchParams(), "owned"));
  const bySlug = Object.fromEntries(sites.map((s) => [s.slug, s.access]));
  expect(bySlug).toMatchObject({ [priv]: "private", [pub]: "public", [link]: "link", [team]: "team" });
});
