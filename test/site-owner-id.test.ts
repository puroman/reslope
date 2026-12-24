import { afterEach, expect, it } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { putUserSiteRole } from "./site-role";
import { GET as itemGET } from "@/lib/application/site";


const origin = "https://owner.test";
afterEach(async () => { await closeDbForTests(); });

async function identity() {
  const user = await upsertUser({ authProvider: "owner-id", providerSubject: createId("u"), email: createId("e") + "@example.com", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, cookie: cookie.split(";")[0] };
}
const read = async (slug: string, cookie = "") => {
  const res = await itemGET(new Request(`${origin}/api/v1/artifacts/${slug}`, { headers: cookie ? { cookie } : {} }), { params: Promise.resolve({ slug }) });
  expect(res.status).toBe(200);
  return res.json();
};

it("shows site.ownerId to the owner and editors, not to readers", async () => {
  const owner = await identity(), editor = await identity(), reader = await identity();
  const { site } = await createSite({ mode: "paste", html: "<title>o</title><body>x</body>" }, { ownerId: owner.user.id });
  await putUserSiteRole(rbacQuery, site.id, editor.user.id, "editor", null);

  const mine = await read(site.slug, owner.cookie);
  expect(mine.site.ownerId).toBe(owner.user.id);
  expect(mine.sourceAccess).toBe(true);

  for (const who of [reader.cookie, ""]) {
    const body = await read(site.slug, who);
    expect(body.site).not.toHaveProperty("ownerId");
    expect(body.site).toMatchObject({ slug: site.slug, id: site.id });
  }
  const edited = await read(site.slug, editor.cookie);
  expect(edited.sourceAccess).toBe(true);
  expect(edited.site.ownerId).toBe(owner.user.id);
});
