import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as readMain, PUT as changeMain } from "@/lib/application/main-sharing";
import { GET as readAccess } from "@/lib/application/sharing";
import { commentSettings } from "@/lib/comments/service";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";
import { createSite } from "@/lib/sites";

const origin = "https://hub.example";
beforeEach(() => vi.stubEnv("RESLOPE_PUBLIC_URL", origin));
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});

async function account(domain = "work.example") {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email: `${createId("mail")}@${domain}`, emailVerified: true });
  return { id: user.id, cookie: (await mintSession(new Request(origin), user.id)).cookie.split(";")[0] };
}
type Account = Awaited<ReturnType<typeof account>>;
const send = (by: Account, method: string, body?: unknown) => new Request(`${origin}/api`, {
  method, headers: { origin, cookie: by.cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
});
async function fixture(owner: Account, visibility = "private") {
  const { site } = await createSite({ mode: "paste", html: "<h1>Plan</h1>" }, { ownerId: owner.id });
  await rbacQuery("UPDATE sites SET visibility=$1 WHERE id=$2", [visibility, site.id]);
  return { slug: site.slug, id: site.id, context: { params: Promise.resolve({ slug: site.slug }) } };
}

it.each(["public", "unlisted"])("closes a guest owner's %s artifact when it starts to be shown as private", async visibility => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example,partner.example");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const owner = await account("partner.example"), site = await fixture(owner, visibility);
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  await commentSettings(send(owner, "PATCH"), site.slug, { mainPolicy: "members" });
  expect((await (await readMain(send(owner, "GET"), site.context)).json()).policy).toEqual({ audience: "private", comments: true });
  expect(await (await readAccess(send(owner, "GET"), site.context)).json()).toMatchObject({ visibility: "private", access: "private" });
  expect(await canReadSite(new Request(origin), (await getSite(site.id))!)).toBe(false);
});

it("answers a stranger's main-link changes like a missing artifact", async () => {
  const site = await fixture(await account()), stranger = await account();
  const attempts = () => Promise.all([
    { action: "custom", policy: { audience: "public", comments: true } }, { action: "follow" }, { action: "stop" }, { action: "reset-passcode" },
  ].map(change => changeMain(send(stranger, "PUT", change), site.context)));
  for (const response of await attempts()) {
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Document not found" });
  }
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [site.id]);
  expect((await attempts()).map(response => response.status)).toEqual([403, 403, 403, 403]);
});

it("does not reopen a closed artifact when only its comments change", async () => {
  const owner = await account(), site = await fixture(owner);
  await changeMain(send(owner, "PUT", { action: "custom", policy: { audience: "public", comments: true } }), site.context);
  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  await commentSettings(send(owner, "PATCH"), site.slug, { mainPolicy: "off" });
  expect((await (await readMain(send(owner, "GET"), site.context)).json()).policy).toEqual({ audience: "private", comments: false });
  expect((await getSite(site.id))!.visibility).toBe("private");
});

it("keeps a members-only discussion when the audience changes", async () => {
  const owner = await account(), site = await fixture(owner);
  await commentSettings(send(owner, "PATCH"), site.slug, { mainPolicy: "members" });
  for (const audience of ["public", "login", "passcode", "private"]) {
    expect((await changeMain(send(owner, "PUT", { action: "custom", policy: { audience, comments: true } }), site.context)).status).toBe(200);
    expect(await rbacQuery("SELECT main_policy FROM site_comment_settings WHERE site_id=$1", [site.id])).toEqual([{ main_policy: "members" }]);
  }
});
