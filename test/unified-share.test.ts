import { afterEach, expect, it, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { putTenantAdmin } from "@/lib/role-bindings";
import { putUserSiteRole } from "./site-role";
import { GET as sharing } from "@/lib/application/sharing";
import { GET as mainSharing, PUT as setMainSharing } from "@/lib/application/main-sharing";
import { POST as createBinding, PATCH as changeBinding, DELETE as removeBinding } from "@/lib/application/account/bindings";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";
import { pendingAudience } from "@reslope/ui/sharing/main-sharing-model";
import { shareClipboardText, strongerAccess, writeShareBinding } from "../packages/ui/sharing/unified-share-model";

const origin = "https://sharing.example";
afterEach(closeDbForTests);
async function member(name: string) {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("person"), displayName: name,
    email: name.toLowerCase().replaceAll(" ", ".") + "@example.com", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, cookie };
}
async function setup() {
  const owner = await member("Sam Kim"), reader = await member("Jae Lee"), outsider = await member("Ana Ruiz");
  const { site } = await createSite({ mode: "paste", html: "<h1>Sample</h1>" }, { ownerId: owner.user.id });
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [outsider.user.id]);
  const context = { params: Promise.resolve({ slug: site.slug }) };
  function req(cookie: string, path: string, init?: RequestInit) {
    return new Request(origin + path, { ...init, headers: { cookie, origin, "content-type": "application/json", ...init?.headers } });
  }
  const path = `/api/v1/artifacts/${site.slug}/sharing?panel=1`;
  const read = (cookie: string, suffix = "", reason = "") => sharing(req(cookie, path + suffix, { headers: managementReasonHeaders(reason) }), context);
  const policyPath = `/api/v1/artifacts/${site.slug}/main-sharing`;
  const changed = await setMainSharing(req(owner.cookie, policyPath, { method: "PUT",
    body: JSON.stringify({ action: "custom", policy: { audience: "private", comments: true } }),
  }), context);
  expect(changed.status).toBe(200);
  return { owner, reader, outsider, site, read, req, context, policyPath };
}

it("uses the existing grant API for create, change, removal and undo without changing main link policy", async () => {
  const f = await setup();
  const write = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const id = path.split("/").at(-1)!;
    const context = { params: Promise.resolve({ id }) };
    const request = f.req(f.owner.cookie, path, init);
    return init?.method === "POST" ? createBinding(request) : init?.method === "PATCH" ? changeBinding(request, context) : removeBinding(request, context);
  });
  const main = async () => (await mainSharing(f.req(f.owner.cookie, f.policyPath), f.context)).json();
  const initial = await main();
  const subject = { type: "user" as const, id: f.reader.user.id };
  const mutate = (previous: Awaited<ReturnType<typeof writeShareBinding>>, role: "editor" | "commenter" | null) =>
    writeShareBinding(write, f.site.id, subject, previous, role);
  const created = await mutate(null, "editor");
  expect(created).toMatchObject({ roleId: "editor", revision: 1 });
  const updated = await mutate(created, "commenter");
  expect(updated).toMatchObject({ id: created?.id, roleId: "commenter", revision: 2 });
  await expect(mutate(created, null)).rejects.toMatchObject({ status: 409 });
  await expect(mutate(updated, null)).resolves.toBeNull();
  const undone = await mutate(null, "commenter");
  expect(undone).toMatchObject({ roleId: "commenter" });
  const after = await main();
  expect(after.policy).toEqual(initial.policy);
  expect(after.revision).toBe(initial.revision);
  expect(write.mock.calls.every(([path]) => String(path).startsWith("/api/v1/authorization/bindings"))).toBe(true);
});

it("scopes the roster and search to account access and keeps administrative writes behind an audited reason", async () => {
  const f = await setup();
  await putUserSiteRole(rbacQuery, f.site.id, f.reader.user.id, "viewer", f.owner.user.id);
  const reader = await f.read(f.reader.cookie);
  expect(reader.status).toBe(200);
  expect(reader.headers.get("cache-control")).toBe("private, no-store");
  expect(await reader.json()).toMatchObject({ owner: { name: "Sam Kim", email: null }, canManageMembers: false,
    bindings: [{ roleId: "viewer", canEdit: false, person: { name: "Jae Lee", email: null } }] });
  expect(await (await f.read(f.reader.cookie, "&q=Sam")).json()).toEqual({ members: [] });
  expect((await f.read(f.outsider.cookie)).status).toBe(404);
  expect(await (await f.read(f.owner.cookie, "&q=Ana")).json()).toEqual({ members: [] });
  expect(await (await f.read(f.owner.cookie, "&q=j")).json()).toEqual({ members: [] });
  await putTenantAdmin(rbacQuery, f.site.tenantId, f.reader.user.id, true, f.owner.user.id);
  const search = await (await f.read(f.owner.cookie, "&q=Jae")).json();
  expect(search.members).toContainEqual(expect.objectContaining({
    person: expect.objectContaining({ id: f.reader.user.id }),
    binding: expect.objectContaining({ roleId: "viewer", revision: 1 }),
    access: expect.objectContaining({ inheritedRole: "tenant-admin" }),
  }));
  expect(await (await f.read(f.reader.cookie)).json()).toMatchObject({ requiresManagementReason: true, canManageMembers: false });
  const reason = "Review audience for launch";
  expect(await (await f.read(f.reader.cookie, "", reason)).json()).toMatchObject({ requiresManagementReason: true, canManageMembers: true });
  const save = (managementReason: string) => setMainSharing(f.req(f.reader.cookie, f.policyPath, {
    method: "PUT", body: JSON.stringify({ action: "custom", policy: { audience: "anyone", comments: true } }),
    headers: managementReasonHeaders(managementReason),
  }), f.context);
  expect((await save("")).status).toBe(403);
  expect((await save(reason)).status).toBe(200);
  expect(await rbacQuery("SELECT reason FROM rbac_audit WHERE target_id=$1 AND action='site.management'", [f.site.id]))
    .toContainEqual({ reason });
  expect(await (await f.read("")).json()).toMatchObject({ owner: null, bindings: [], bindingCount: 0, audience: "anyone" });
});

it("prepares a draft without changing the saved audience or clipboard payload", () => {
  const current = { audience: "passcode", comments: false } as const;
  expect(pendingAudience(current, "passcode")).toBeNull();
  expect(pendingAudience(current, "private")).toEqual({ audience: "private", comments: false });
  expect(shareClipboardText("/s/pricing", "secret", "Passcode")).toBe("/s/pricing\nPasscode: secret");
  expect(shareClipboardText("/v/independent", null, "Passcode")).toBe("/v/independent");
  expect(strongerAccess("viewer", { inheritedRole: "tenant-admin", opensMainLink: true })).toBe("tenant-admin");
  expect(strongerAccess("editor", { inheritedRole: "viewer", opensMainLink: true })).toBeNull();
});
