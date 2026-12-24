import { afterEach, expect, it, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import * as timing from "@/lib/upload-timing";
import { putTenantAdmin } from "@/lib/role-bindings";
import { putUserSiteRole } from "./site-role";
import { readSharePanel } from "@/lib/application/account/share-panel";
import { PUT as setMainSharing } from "@/lib/application/main-sharing";
import type { SharePanelData, ShareMemberResult } from "@reslope/contracts/share-panel";

afterEach(async () => { vi.restoreAllMocks(); await closeDbForTests(); });
it.skipIf(process.env.RESLOPE_DB_DRIVER !== "postgres")("bounds roster and search queries as the number of people grows", async () => {
  const owner = await upsertUser({ authProvider: "test", providerSubject: createId("owner") });
  const { cookie } = await mintSession(new Request("https://sharing.example"), owner.id);
  const { site } = await createSite({ mode: "paste", html: "<p>Batch access</p>" }, { ownerId: owner.id });
  const request = (suffix = "", init?: RequestInit) => new Request(`https://sharing.example/api/v1/artifacts/${site.slug}/sharing?panel=1${suffix}`, {
    ...init, headers: { cookie, origin: "https://sharing.example", "content-type": "application/json" },
  });
  expect((await setMainSharing(request("", { method: "PUT", body: JSON.stringify({ action: "custom", policy: { audience: "login", comments: true } }) }),
    { params: Promise.resolve({ slug: site.slug }) })).status).toBe(200);
  const prefix = createId("BatchPerson");
  const ids: string[] = [];
  async function addPeople(n: number) {
    for (let i = 0; i < n; i++) {
      const user = await upsertUser({ authProvider: "test", providerSubject: createId("person"), displayName: `${prefix} ${ids.length}` });
      ids.push(user.id);
      await putUserSiteRole(rbacQuery, site.id, user.id, "viewer", owner.id);
    }
  }
  await addPeople(2);
  await readSharePanel(request(), site);
  const queries = vi.spyOn(timing, "uploadCount");
  async function measure(suffix = "") {
    queries.mockClear();
    const data = await readSharePanel(request(suffix), site);
    return { data, count: queries.mock.calls.filter(([name]) => name === "bunSql").length };
  }
  const smallRoster = await measure(), smallSearch = await measure(`&q=${prefix}`);
  expect((smallRoster.data as SharePanelData).bindings).toHaveLength(2);
  expect((smallSearch.data as { members: ShareMemberResult[] }).members).toHaveLength(2);
  await addPeople(18);
  const largeRoster = await measure(), largeSearch = await measure(`&q=${prefix}`);
  expect((largeRoster.data as SharePanelData).bindings).toHaveLength(20);
  expect((largeSearch.data as { members: ShareMemberResult[] }).members).toHaveLength(10);
  console.info(`Share queries: roster 2=${smallRoster.count}, 20=${largeRoster.count}; search 2=${smallSearch.count}, 10=${largeSearch.count}`);
  expect(smallRoster.count).toBeGreaterThan(0);
  expect(smallSearch.count).toBeGreaterThan(0);
  expect(largeRoster.count).toBe(smallRoster.count);
  expect(largeSearch.count).toBe(smallSearch.count);
  for (const row of (largeRoster.data as SharePanelData).bindings) {
    expect(row.access).toEqual({ inheritedRole: null, opensMainLink: true });
  }
  for (const member of (largeSearch.data as { members: ShareMemberResult[] }).members) {
    const row = (largeRoster.data as SharePanelData).bindings.find(row => row.person?.id === member.person.id)!;
    expect(member.binding).toEqual(row);
    expect(member.access).toEqual(row.access);
  }
  await putTenantAdmin(rbacQuery, site.tenantId, ids[0], true, owner.id);
  await rbacQuery("DELETE FROM tenant_members WHERE tenant_id=$1 AND user_id=$2", [site.tenantId, ids[1]]);
  await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [ids[2]]);
  await rbacQuery("UPDATE users SET guest_since=1 WHERE id=$1", [ids[3]]);
  await rbacQuery("INSERT INTO role_bindings(id,subject_type,subject_tenant_id,resource_type,resource_site_id,role_id,created_at,updated_at) VALUES($1,'tenant',$2,'site',$3,'editor',1,1)",
    [createId("binding"), site.tenantId, site.id]);
  await rbacQuery("INSERT INTO role_bindings(id,subject_type,resource_type,resource_site_id,role_id,created_at,updated_at) VALUES($1,'everyone','site',$2,'commenter',1,1)",
    [createId("binding"), site.id]);
  async function checkAccess(audience: string, opens: boolean[]) {
    await rbacQuery("UPDATE site_sharing_state SET audience=$1 WHERE site_id=$2", [audience, site.id]);
    const panel = await readSharePanel(request(), site) as SharePanelData;
    const roles = ["tenant-admin", "commenter", null, null, "editor"];
    for (let i = 0; i < roles.length; i++) {
      const access = panel.bindings.find(row => row.person?.id === ids[i])?.access;
      expect(access?.opensMainLink).toBe(opens[i]);
      if (i !== 3) expect(access?.inheritedRole).toBe(roles[i]);
    }
    expect(panel.bindings.filter(row => !row.person).map(row => row.access)).toEqual([null, null]);
  }
  await checkAccess("login", [true, true, false, false, true]);
  await checkAccess("tenant", [true, false, false, false, true]);
  await checkAccess("private", [false, false, false, false, false]);
  await checkAccess("anyone", [true, true, true, true, true]);
});
