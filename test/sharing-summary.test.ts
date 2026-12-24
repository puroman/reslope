import { afterEach, expect, it } from "vitest";
import { closeDbForTests, rbacQuery as query } from "@/lib/db";
import { createId } from "@/lib/metadata-model";
import { upsertUser } from "@/lib/db-accounts";
import { mintSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { GET } from "@/lib/application/sharing";
import { putUserSiteRole } from "./site-role";

afterEach(closeDbForTests);
const base = "https://sharing.example";
async function team() {
  const user = (email: string, displayName?: string) => upsertUser({
    email, ...(displayName ? { displayName } : {}), authProvider: "test", providerSubject: createId(displayName ? "member" : "owner"),
  });
  const { id: owner } = await user("owner@example.com");
  const { site } = await createSite({ mode: "paste", html: "<h1>Private</h1>" }, { ownerId: owner });
  const readers = [];
  for (let n = 0; n < 5; n++) {
    const { id } = await user("member" + n + "@example.com", "Member " + n);
    await putUserSiteRole(query, site.id, id, "viewer", owner);
    readers.push(id);
  }
  const reader = readers[0];
  const cookies = new Map<string, string>();
  for (const id of [owner, reader]) cookies.set(id, (await mintSession(new Request(base), id)).cookie);
  function visit(id?: string, url = base + "?summary=1") {
    const req = id ? new Request(url, { headers: { cookie: cookies.get(id)! } }) : new Request(url);
    return GET(req, { params: Promise.resolve({ slug: site.slug }) });
  }
  return { owner, reader, site, visit };
}

it("shows the owner just three names on request and none by default", async () => {
  const { owner, site, visit } = await team();
  const preview = await visit(owner, base + "/api/v1/artifacts/" + site.slug + "/sharing?summary=1");
  expect(preview.status).toBe(200);
  expect(preview.headers.get("cache-control")).toBe("private, no-store");
  const result = await preview.json();
  expect(result).toMatchObject({ canManageMembers: true, moreMembers: true });
  expect(result.members).toHaveLength(3);
  for (const entry of result.members) expect(entry.name).toMatch(/^Member /);
  expect((await (await visit(owner, base)).json()).members).toBeUndefined();
});
it.each(["viewer", "guest"])("denies summary requests from a %s", async role => {
  const { reader, visit } = await team();
  expect((await visit(role === "viewer" ? reader : undefined)).status).toBe(403);
});
it("withholds names from a site administrator lacking member management", async () => {
  const { owner, reader, site, visit } = await team();
  expect((await visit(reader)).status).toBe(403);
  await putUserSiteRole(query, site.id, reader, "site-admin", owner);
  await query("DELETE FROM role_permissions WHERE role_id='site-admin' AND permission_code='site.members.manage'");
  try {
    const response = await visit(reader);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ members: [], moreMembers: false, canManageMembers: false });
  } finally {
    await query("INSERT INTO role_permissions(role_id,permission_code) VALUES('site-admin','site.members.manage')");
  }
});
