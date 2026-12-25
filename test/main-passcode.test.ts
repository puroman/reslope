import { expect, it, vi } from "vitest";
import { setSharingPreference } from "@/lib/application/account/sharing-preferences";
import { scopeChange } from "@/lib/application/account/sharing-scopes";
import { POST as unlock } from "@/lib/application/main-passcode-unlock";
import { GET, PUT } from "@/lib/application/main-sharing";
import { resolveCommentAccess } from "@/lib/comments/access";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { getSite } from "@/lib/db-sites";
import { admittedMainPasscode, managedMainPasscode } from "@/lib/main-passcode";
import { authorizePreview } from "@/lib/preview-access";
import { previewSecret, rotatePreviewSecret } from "@/lib/preview-secret";
import { mintSession } from "@/lib/session";
import { canReadSite, canReadVersion, couldReadSite } from "@/lib/share";
import { createSite } from "@/lib/sites";
import { account, origin, route, workspace } from "./fixtures/administration";

workspace();

const policy = { comments: true, audience: "passcode" } as const;
const anonymous = () => new Request(origin);

async function page() {
  vi.stubEnv("RESLOPE_MODERATION", "off");
  const { id: ownerId } = await account();
  const { site: { slug, id } } = await createSite({ mode: "paste", html: "<h1>Review copy</h1>" }, { ownerId });
  const { cookie } = await mintSession(anonymous(), ownerId);
  const owner = { cookie, origin };
  const path = "/api/v1/artifacts/" + slug + "/main-sharing";
  const context = route({ slug });
  function sharing(headers: Record<string, string>, method = "GET", body?: unknown) {
    return new Request(origin + path, {
      method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body),
    });
  }
  const change = (action: unknown, headers = owner) => PUT(sharing(headers, "PUT", action), context);
  return {
    ownerId, id, owner, read: () => sharing(owner), change,
    inspect: (headers = owner) => GET(sharing(headers), context),
    select: (audience: string) => change({ action: "custom", policy: { ...policy, audience } }),
    submit: (body: unknown, from = origin) => unlock(sharing(
      from === "null" ? { origin: from } : { origin: from, cookie: "" }, "POST", body,
    ), context),
    visit: (proof: string) => sharing({ origin, cookie: proof }),
    stored: () => rbacQuery("SELECT * FROM main_link_passcodes WHERE site_id=$1", [id]),
    current: async () => (await getSite(id))!,
  };
}

async function protectedPage() {
  const item = await page();
  const response = await item.select("passcode");
  expect(response.status).toBe(200);
  const state = await response.json();
  const passcode: string = state.passcode;
  const reset = async () => {
    const result = await item.change({ action: "reset-passcode", expectedRevision: state.revision });
    expect(result.status).toBe(200);
    const updated = await result.json();
    expect(updated.passcode).not.toBe(passcode);
    return updated.passcode as string;
  };
  return { ...item, state, passcode, reset, site: await item.current() };
}

async function admitted(page?: Awaited<ReturnType<typeof protectedPage>>) {
  const item = page ?? await protectedPage();
  expect((await item.submit({ passcode: "WRONG1" })).status).toBe(403);
  const result = await item.submit({ passcode: item.passcode.toLowerCase() });
  expect(result.status).toBe(200);
  const header = result.headers.get("set-cookie")!;
  const cookie = header.split(";")[0];
  return { ...item, header, cookie, visitor: item.visit(cookie) };
}

async function inspectProtection() {
  const item = await protectedPage();
  expect(item.state.policy.audience).toBe("passcode");
  expect(item.passcode).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
  const rows = await item.stored();
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(item.passcode);
  expect(await (await item.inspect()).json()).toMatchObject({ passcode: item.passcode });
  expect((await item.inspect({ cookie: "", origin })).status).toBe(404);
  const site = await item.current();
  expect(site.visibility).toBe("private");
  expect(await canReadSite(anonymous(), site)).toBe(false);
  expect(await canReadSite(item.read(), site)).toBe(true);
  return { ...item, site };
}

it("a visitor cannot fetch the owner's sharing settings", async () => {
  expect((await (await protectedPage()).inspect({ cookie: "", origin })).status).toBe(404);
});

it("the original address stays locked before entering a code", async () => {
  expect(await canReadSite(anonymous(), (await protectedPage()).site)).toBe(false);
});

it.each([
  ["wrong code", { passcode: "WRONG1" }, 403],
  ["null body", null, 400],
  ["oversized code", { passcode: "A".repeat(4096) }, 413],
] as const)("unlock rejects %s", async (_, body, status) => {
  const reply = await (await protectedPage()).submit(body);
  expect(reply.status).toBe(status);
  expect(reply.headers.has("set-cookie")).toBe(false);
});

it("the no-referrer form can unlock from an opaque origin", async () => {
  const { submit, passcode, change, owner, visit, current, id } = await protectedPage();
  const reset = { action: "reset-passcode" };
  expect((await change(reset, { origin, cookie: "" })).status).toBe(404);
  expect((await change(reset, { ...owner, origin: "https://different.example" })).status).toBe(401);
  expect((await submit(null)).status).toBe(400);
  expect((await submit({ passcode: "A".repeat(4096) })).status).toBe(413);
  expect((await submit({ passcode }, "null")).status).toBe(200);
  const header = (await submit({ passcode })).headers.get("set-cookie")!;
  expect(header).toContain("HttpOnly; SameSite=Lax");
  expect(header).toContain("Secure");
  const cookie = header.split(";")[0];
  const site = await current();
  const proof = (value: string) => admittedMainPasscode(visit(value), site);
  expect(await proof(cookie)).not.toBeNull();
  expect(await proof(cookie + "; " + cookie)).toBeNull();
  expect(await proof(cookie.slice(0, -1) + "!")).toBeNull();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 13 * 3_600_000);
  try {
    expect(await proof(cookie)).toBeNull();
  } finally {
    clock.mockRestore();
  }
  await rbacQuery("UPDATE sites SET taken_down_at=$1 WHERE id=$2", [Date.now(), id]);
  expect(await admittedMainPasscode(visit(cookie), await current())).toBeNull();
  expect((await submit({ passcode })).status).toBe(404);
});

it("a lowercase answer sets a secure browser cookie for the current version", async () => {
  const { header, visitor, site } = await admitted();
  expect(header).toContain("HttpOnly; SameSite=Lax");
  expect(header).toContain("Secure");
  expect(await admittedMainPasscode(visitor, site)).not.toBeNull();
  expect(await canReadVersion(visitor, site, site.currentVersionId)).toBe(true);
});

it.each(["duplicate", "damaged", "13 hours old"] as const)("rejects a proof that is %s", async variant => {
  const { site, visit, cookie } = await admitted();
  if (variant === "13 hours old") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 13 * 3_600_000);
  const input = { duplicate: cookie + "; " + cookie, damaged: cookie.slice(0, -1) + "!", "13 hours old": cookie };
  expect(await admittedMainPasscode(visit(input[variant]), site)).toBeNull();
});

it.each(["existing cookie", "fresh unlock"])("a takedown blocks a visitor's %s", async method => {
  const item = await admitted();
  await rbacQuery("UPDATE sites SET taken_down_at=$1 WHERE id=$2", [Date.now(), item.id]);
  if (method === "existing cookie") {
    const site = await item.current();
    expect(await admittedMainPasscode(item.visitor, site)).toBeNull();
    expect([await couldReadSite(item.visitor, site), await couldReadSite(item.visit(""), site)]).toEqual([true, false]);
  }
  else expect((await item.submit({ passcode: item.passcode })).status).toBe(404);
});

it.each([
  ["a signed-out visitor", 404],
  ["an owner on a different origin", 401],
] as const)("reset refuses requests from %s", async (_, status) => {
  const { owner, change } = await protectedPage();
  const headers = status === 404 ? { origin, cookie: "" } : { ...owner, origin: "https://different.example" };
  expect((await change({ action: "reset-passcode" }, headers)).status).toBe(status);
});

it("reset invalidates the previous answer", async () => {
  const { reset, submit, passcode } = await admitted();
  await reset();
  expect((await submit({ passcode })).status).toBe(403);
});

it("reset removes access through the previous cookie", async () => {
  const { reset, site, visitor } = await admitted();
  expect(await canReadSite(visitor, site)).toBe(true);
  await reset();
  expect(await canReadSite(visitor, site)).toBe(false);
});

it("reset retires a preview key usable without cookies", async () => {
  const { reset, site, visitor } = await admitted();
  const key = (await authorizePreview(visitor, site, null))!.key;
  expect(key).toBeTruthy();
  expect(await authorizePreview(anonymous(), site, key)).not.toBeNull();
  await reset();
  expect(await authorizePreview(anonymous(), site, key)).toBeNull();
});

it("reset removes comment access even when reader comments are enabled", async () => {
  const { reset, site, visitor } = await admitted();
  const scope = { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" as const } };
  await rbacQuery("UPDATE site_comment_settings SET reader_access=1 WHERE site_id=$1", [site.id]);
  const readable = async () => describeCommentPermissions(await resolveCommentAccess(visitor, site, scope)).canRead;
  expect(await readable()).toBe(true);
  await reset();
  expect(await readable()).toBe(false);
});

it("a second reset with the previous revision conflicts", async () => {
  const { reset, change, state } = await protectedPage();
  await reset();
  expect((await change({ action: "reset-passcode", expectedRevision: state.revision })).status).toBe(409);
});

it("switching to anyone erases the row and switching back keeps prior visitors out", async () => {
  const item = await admitted(await inspectProtection());
  const { site, visitor } = item;
  expect(await canReadVersion(visitor, site, site.currentVersionId)).toBe(true);
  const key = (await authorizePreview(visitor, site, null))!.key;
  expect(key).toBeTruthy();
  const preview = () => authorizePreview(anonymous(), site, key);
  expect(await preview()).not.toBeNull();

  await rbacQuery("UPDATE site_comment_settings SET reader_access=1 WHERE site_id=$1", [site.id]);
  const scope = { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" as const } };
  const comments = async () => describeCommentPermissions(await resolveCommentAccess(visitor, site, scope)).canRead;
  expect(await comments()).toBe(true);
  const next = await item.reset();
  expect((await item.submit({ passcode: item.passcode })).status).toBe(403);
  expect(await canReadSite(visitor, site)).toBe(false);
  expect(await preview()).toBeNull();
  expect(await comments()).toBe(false);
  expect((await item.change({ action: "reset-passcode", expectedRevision: item.state.revision })).status).toBe(409);
  expect((await item.select("anyone")).status).toBe(200);
  expect(await item.stored()).toEqual([]);
  const replacement = await (await item.select("passcode")).json();
  expect(replacement.passcode).not.toBe(next);
  expect(await canReadSite(item.visitor, await item.current())).toBe(false);
});

it("the code still works after preview key rotation and a database restart", async () => {
  const { id, passcode, submit } = await protectedPage();
  await rotatePreviewSecret((await previewSecret()).revision, { kind: "token", userId: null });
  await closeDbForTests();
  expect(await managedMainPasscode(id)).toBe(passcode);
  expect((await submit({ passcode })).status).toBe(200);
});

it("a publishing default cannot require a passcode", async () => {
  await expect(setSharingPreference((await page()).read(), "init", policy)).rejects.toThrow();
});

it("an inherited scope cannot require a passcode", async () => {
  const { read } = await page();
  await expect(setSharingPreference(read(), "init", policy)).rejects.toThrow();
  await expect(scopeChange(read(), null, { enabled: true, policy })).rejects.toThrow();
});

it.each(["built-in", "member only", "matching default"])("organisation selection with a %s workspace", async scenario => {
  const { inspect, id, ownerId } = await page();
  const availability = async () => (await (await inspect()).json()).organization;
  expect((await availability()).canSelect).toBe(false);
  if (scenario === "built-in") return;

  const team = "review-" + id;
  await rbacQuery("INSERT INTO tenants(id,name) VALUES($1,'Design team')", [team]);
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [team, ownerId]);
  await rbacQuery("UPDATE sites SET tenant_id=$1 WHERE id=$2", [team, id]);
  expect((await availability()).canSelect).toBe(false);
  if (scenario === "member only") return;

  await rbacQuery("UPDATE users SET tenant_id=$1 WHERE id=$2", [team, ownerId]);
  expect(await availability()).toEqual({ name: "Design team", canSelect: true });
});

it.each([["member only", false], ["matching default", true]] as const)("the first organisation check in a %s workspace", async (_, matches) => {
  const { inspect, id, ownerId } = await page();
  const team = "first-" + id;
  await rbacQuery("INSERT INTO tenants(id,name) VALUES($1,'Reviewers')", [team]);
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [team, ownerId]);
  await rbacQuery("UPDATE sites SET tenant_id=$1 WHERE id=$2", [team, id]);
  if (matches) await rbacQuery("UPDATE users SET tenant_id=$1 WHERE id=$2", [team, ownerId]);
  expect((await (await inspect()).json()).organization).toEqual({ name: "Reviewers", canSelect: matches });
});

it("a first visit from the same origin can unlock the main link without a cookie", async () => {
  const { site, passcode, visit } = await protectedPage();
  const { slug } = site;
  const submission = new Request(origin + "/api/v1/artifacts/" + slug + "/main-sharing/unlock", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ passcode }),
  });
  expect(submission.headers.has("cookie")).toBe(false);
  const response = await unlock(submission, route({ slug }));
  expect(response.status).toBe(200);
  const proof = response.headers.get("set-cookie")!.split(";")[0];
  expect(await admittedMainPasscode(visit(proof), site)).not.toBeNull();
});
