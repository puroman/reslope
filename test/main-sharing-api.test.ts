import { expect, it, afterEach, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite, listSiteSummaries } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { resolveCommentAccess } from "@/lib/comments/access";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { createComment } from "@/lib/comments/service";
import { GET, PUT } from "@/lib/application/main-sharing";
import { POST as share } from "@/lib/application/shares";
import { canReadSite, resolveShareAccess } from "@/lib/share";

const origin = "https://sharing.test";
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});

async function login(authProvider: string, role = "owner") {
  const { id } = await upsertUser({ authProvider, providerSubject: createId(role) });
  const { cookie } = await mintSession(new Request(origin), id);
  return { cookie, id };
}
async function publish(title: string, provider?: string) {
  const user = provider ? await login(provider) : null;
  const guest = user ? undefined : createId("anonymous");
  const owner = user ? { ownerId: user.id } : { anonOwnerId: guest };
  const { site } = await createSite({ mode: "paste", html: "<h1>" + title + "</h1>" }, owner);
  const cookie = user?.cookie ?? "__Host-reslope_anon=" + guest;
  const endpoint = origin + "/api/v1/artifacts/" + site.slug + "/main-sharing";
  const context = { params: Promise.resolve({ slug: site.slug }) };
  const headers = { origin, cookie, "content-type": "application/json" };
  const request = (method: string, data?: object, url = endpoint) =>
    new Request(url, { method, headers, body: JSON.stringify(data) });
  const save = (data: object, url?: string) => PUT(request("PUT", data, url), context);
  const read = async (root = false) => (await GET(root ? new Request(origin, { headers: { cookie } }) : request("GET"), context)).json();
  const policy = (audience: string, comments: boolean, url?: string, expectedRevision?: number) =>
    save({ action: "custom", policy: { audience, comments }, expectedRevision }, url);
  return { site, save, policy, read, createLink: () => share(request("POST", { policy: "public" }), context) };
}

it("changes listing immediately while the independent link lives until stop", async () => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  const { site, read, policy, save, createLink } = await publish("Share now", "test");
  const response = await createLink();
  expect(response.status).toBe(201);
  const { token } = await response.json();
  const active = async () => (await resolveShareAccess(new Request(origin), token)).ok;
  const unlisted = ["anyone", "unlisted", false, true] as const;
  for (const [audience, visibility, listed, readable] of [
    unlisted, ["public", "public", true, true], unlisted, ["tenant", "private", false, false],
  ] as const) {
    const update = await policy(audience, false);
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({ pending: false, policy: { audience, comments: false } });
    const current = (await getSite(site.id))!;
    expect(current.visibility).toBe(visibility);
    expect(await canReadSite(new Request(origin), current)).toBe(readable);
    expect((await listSiteSummaries()).some(row => row.slug === site.slug)).toBe(listed);
    expect(await active()).toBe(true);
    expect(await read()).toMatchObject({ pending: false, links: 1 });
  }
  expect((await save({ action: "stop" })).status).toBe(200);
  expect(await read()).toMatchObject({ links: 0, members: 0, policy: { audience: "private", comments: false } });
  expect(await active()).toBe(false);
});

it("refuses an old revision after the owner has closed access", async () => {
  const { policy, read } = await publish("Revision guard", "sharing-revision");
  expect((await policy("anyone", true, origin)).status).toBe(200);
  const { revision } = await read(true);
  expect((await policy("private", true, origin)).status).toBe(200);
  expect((await policy("anyone", false, origin, revision)).status).toBe(409);
  expect(await read(true)).toMatchObject({ policy: { audience: "private", comments: true } });
});

it.each([
  ["off", false, "off"], ["login", true, "login"], ["members", false, "members"], ["missing", true, "login"],
] as const)("preserves discussion access when the original setting is %s", async (initial, signedIn, stored) => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public");
  const { site, policy } = await publish("Legacy discussion");
  const { cookie } = await login("legacy-sharing", "reader");
  const reader = new Request(origin, { headers: { origin, cookie } });
  const scope = { siteId: site.id, entry: { kind: "main" as const }, versionId: site.currentVersionId };
  await createComment(reader, site.slug, {
    scope, body: "Existing legacy discussion", clientRequestId: crypto.randomUUID(),
    anchor: { schemaVersion: 1, kind: "document", filePath: "index.html" },
  });
  if (initial === "missing") await rbacQuery("DELETE FROM site_comment_settings WHERE site_id=$1", [site.id]);
  else await rbacQuery("UPDATE site_comment_settings SET main_policy=$1,reader_access=0 WHERE site_id=$2", [initial, site.id]);
  const settings = () => rbacQuery("SELECT main_policy,reader_access FROM site_comment_settings WHERE site_id=$1", [site.id]);
  const readers = [new Request(origin), reader];
  const access = (current: typeof site) => Promise.all(readers.map(async viewer =>
    describeCommentPermissions(await resolveCommentAccess(viewer, current, scope)).canRead));
  expect(await access(site)).toEqual([false, signedIn]);
  for (const audience of ["anyone", "public"]) {
    const update = await policy(audience, initial !== "off");
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({ pending: false, policy: { audience } });
    expect(await access((await getSite(site.id))!)).toEqual([false, signedIn]);
    expect(await settings()).toMatchObject([{ main_policy: stored, reader_access: 0 }]);
  }
  expect((await policy("anyone", false, origin)).status).toBe(200);
  expect(await settings()).toMatchObject([{ main_policy: "off", reader_access: 0 }]);
});
