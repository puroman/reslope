import { afterEach, describe, expect, it } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { normalizeTag, splitTag } from "@reslope/contracts/tag-format";

const origin = "https://tags.test";
async function actor() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("user"), email: createId("mail") + "@test.example", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, headers: { origin, cookie: cookie.split(";")[0], "content-type": "application/json" } };
}
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
async function shareWithTeam(siteId: string, ownerId: string) {
  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [siteId]);
  await rbacQuery(
    "INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,source_id,revision,updated_at) VALUES($1,$2,'login',1,'manual',NULL,1,$3) ON CONFLICT (site_id) DO UPDATE SET audience='login'",
    [siteId, ownerId, Date.now()],
  );
}

afterEach(async () => { await closeDbForTests(); });

describe("tag spelling", () => {
  it("normalizes case, spaces and stray characters, keeping one group prefix", () => {
    expect(normalizeTag("  Email  ")).toBe("email");
    expect(normalizeTag("#Onboarding Flow")).toBe("onboarding-flow");
    expect(normalizeTag("Project: Cloud App")).toBe("project:cloud-app");
    expect(normalizeTag("type:report!")).toBe("type:report");
    expect(normalizeTag("项目")).toBe("项目");
    expect(normalizeTag(":cloud")).toBe("cloud");
    for (const bad of ["", "   ", ":", "project:", "!!!", "x".repeat(60)]) expect(normalizeTag(bad)).toBeNull();
  });
  it("splits only on known groups", () => {
    expect(splitTag("project:cloud", ["project", "type"])).toEqual({ group: "project", value: "cloud" });
    expect(splitTag("client:acme", ["project", "type"])).toEqual({ group: null, value: "client:acme" });
    expect(splitTag("email", ["project"])).toEqual({ group: null, value: "email" });
  });
});

describe("tagging artifacts", () => {
  it("lets editors replace tags, refuses others, and reports values nobody used before", async () => {
    const owner = await actor(), stranger = await actor();
    const { site } = await createSite({ mode: "paste", html: "<h1>Tagged</h1>" }, { ownerId: owner.user.id });
    const { GET, PUT } = await import("@/lib/application/labels");
    const put = (who: Awaited<ReturnType<typeof actor>>, tags: unknown) =>
      PUT(new Request(`${origin}/api/v1/artifacts/${site.slug}/tags`, { method: "PUT", headers: who.headers, body: JSON.stringify({ tags }) }), params(site.slug));

    const first = await put(owner, ["Project: Cloud", "type:report", "email", "email"]);
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.tags).toEqual(["project:cloud", "type:report", "email"]);
    expect(body.newTags.sort()).toEqual(["email", "project:cloud", "type:report"]);

    const { site: other } = await createSite({ mode: "paste", html: "<h1>Other</h1>" }, { ownerId: owner.user.id });
    const { setSiteTags } = await import("@/lib/tags");
    expect((await setSiteTags(other.id, ["project:cloud", "type:prototype"], owner.user.id)).newTags).toEqual(["type:prototype"]);

    expect((await put(stranger, ["spam"])).status).toBe(403);
    expect((await put(owner, ["fine", "!!!"])).status).toBe(400);
    expect((await put(owner, Array.from({ length: 21 }, (_, i) => `t${i}`))).status).toBe(400);

    const read = await GET(new Request(`${origin}/api/v1/artifacts/${site.slug}/tags`, { headers: owner.headers }), params(site.slug));
    const readBody = await read.json();
    expect(readBody.tags).toEqual(["email", "project:cloud", "type:report"]);
    expect(readBody.groups.map((g: { name: string }) => g.name)).toEqual(["project", "type"]);
  });

  it("filters the feed by every selected tag and counts tags in scope", async () => {
    const owner = await actor();
    const make = async (title: string, tags: string[]) => {
      const { site } = await createSite({ mode: "paste", html: `<h1>${title}</h1>` }, { ownerId: owner.user.id });
      await (await import("@/lib/tags")).setSiteTags(site.id, tags, owner.user.id);
      return site.slug;
    };
    const a = await make("A", ["project:cloud", "type:report"]);
    const b = await make("B", ["project:cloud", "type:prototype"]);
    const c = await make("C", ["project:other", "email"]);
    await make("D", ["email"]);
    const { readDirectory } = await import("@/lib/browse-service");
    const { parseDirectoryQuery } = await import("@/lib/directory-query");
    const read = (qs: string) => readDirectory({ userId: owner.user.id }, parseDirectoryQuery(new URLSearchParams(qs), "owned"));

    const cloud = await read("tag=project:cloud");
    expect(cloud.sites.map((s) => s.slug).sort()).toEqual([a, b].sort());
    expect(cloud.sites.find((s) => s.slug === a)?.tags).toEqual(["project:cloud", "type:report"]);
    const both = await read("tag=Project:Cloud&tag=type:report");
    expect(both.sites.map((s) => s.slug)).toEqual([a]);
    expect(both.query.tags).toEqual(["project:cloud", "type:report"]);
    const counts = (page: typeof cloud) => Object.fromEntries((page.tagCounts ?? []).map((item) => [item.tag, item.count]));
    expect(counts(cloud)).toEqual({ "project:cloud": 2, "project:other": 1, "type:report": 1, "type:prototype": 1 });
    expect(cloud.tagGroups?.map((g) => g.name)).toEqual(["project", "type"]);
    const either = await read("tag=project:cloud&tag=project:other");
    expect(either.sites.map((s) => s.slug).sort()).toEqual([a, b, c].sort());
    expect((await read("tag=project:cloud&tag=project:other&tag=email")).sites.map((s) => s.slug)).toEqual([c]);
    expect((await read("tag=project:cloud&tag=type:prototype")).sites.map((s) => s.slug)).toEqual([b]);
  });

  it("finds tagged work shared with the team, with or without words, and nothing private", async () => {
    const owner = await actor(), teammate = await actor();
    const { site: shared } = await createSite({ mode: "paste", html: "<h1>Retention study</h1>" }, { ownerId: owner.user.id });
    const { site: hidden } = await createSite({ mode: "paste", html: "<h1>Retention notes</h1>" }, { ownerId: owner.user.id });
    await (await import("@/lib/deferred-work")).flushAfterResponseForTests();
    await shareWithTeam(shared.id, owner.user.id);
    await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [hidden.id]);
    const { setSiteTags, readTagCatalog } = await import("@/lib/tags");
    await setSiteTags(shared.id, ["type:research"], owner.user.id);
    await setSiteTags(hidden.id, ["type:research", "secret-codename"], owner.user.id);
    const { searchSites } = await import("@/lib/lookup");

    const listed = await searchSites({ userId: teammate.user.id }, "", 20, ["type:research"]);
    expect(listed.map((r) => [r.slug, r.relationship, r.tags])).toEqual([[shared.slug, "team", ["type:research"]]]);
    const worded = await searchSites({ userId: teammate.user.id }, "retention", 20, ["type:research"]);
    expect(worded.map((r) => r.slug)).toEqual([shared.slug]);
    expect((await searchSites({ userId: owner.user.id }, "", 20, ["type:research"])).map((r) => r.slug).sort()).toEqual([shared.slug, hidden.slug].sort());

    const catalog = await readTagCatalog(teammate.user.id);
    expect(catalog.tags.find((t) => t.tag === "type:research")?.count).toBe(1);
    expect(catalog.tags.some((t) => t.tag === "secret-codename")).toBe(false);
  });

  it("lets administrators add a group, which claims existing prefixed tags, and remove it again", async () => {
    const { createTagGroup, removeTagGroup, listTagGroups } = await import("@/lib/tags");
    const group = await createTagGroup("Client");
    expect(group).toMatchObject({ name: "client", label: "Client" });
    expect((await listTagGroups()).map((g) => g.name)).toEqual(["project", "type", "client"]);
    expect(splitTag("client:acme", (await listTagGroups()).map((g) => g.name)).group).toBe("client");
    await expect(createTagGroup("bad name!")).rejects.toThrow();
    expect(await removeTagGroup("client")).toBe(true);
    expect(await removeTagGroup("client")).toBe(false);
  });
});
