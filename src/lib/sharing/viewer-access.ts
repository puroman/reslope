import type { ViewerAccess, ViewerAccessChoice, ViewerAccessState } from "@reslope/contracts/sharing-policy";
import type { RbacQuery } from "@/lib/rbac-store";

/** Added after the frozen 0001 schema. An older server ignores both tables, so an upgrade can be rolled back. */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS site_viewer_access (site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    access TEXT NOT NULL CHECK (access IN ('edit','view')), updated_by TEXT, updated_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tenant_viewer_access (tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    access TEXT NOT NULL CHECK (access IN ('edit','view')), updated_by TEXT, updated_at BIGINT NOT NULL)`,
];
export async function installViewerAccess(q: RbacQuery): Promise<void> {
  for (const table of TABLES) await q(table);
}

/** The artifact's own choice wins, then the organization's, then the installation's. */
function resolve(site: unknown, tenant: unknown, installation: ViewerAccess): ViewerAccessState {
  const inherited = (tenant ?? installation) as ViewerAccess;
  return {
    choice: (site ?? "inherit") as ViewerAccessChoice, effective: (site ?? inherited) as ViewerAccess, inherited,
    source: site ? "artifact" : tenant ? "organization" : "installation",
  };
}

export async function readSiteViewerAccess(q: RbacQuery, siteId: string, installation: ViewerAccess): Promise<ViewerAccessState> {
  const [row] = await q(`SELECT a.access AS own,d.access AS tenant FROM sites s LEFT JOIN site_viewer_access a ON a.site_id=s.id
    LEFT JOIN tenant_viewer_access d ON d.tenant_id=s.tenant_id WHERE s.id=$1`, [siteId]);
  return resolve(row?.own, row?.tenant, installation);
}

export async function readTenantViewerAccess(q: RbacQuery, tenantId: string, installation: ViewerAccess): Promise<ViewerAccessState> {
  const [row] = await q("SELECT access FROM tenant_viewer_access WHERE tenant_id=$1", [tenantId]);
  return { ...resolve(null, row?.access, installation), choice: (row?.access ?? "inherit") as ViewerAccessChoice, inherited: installation };
}

type Target = { table: "site_viewer_access"; key: "site_id"; id: string } | { table: "tenant_viewer_access"; key: "tenant_id"; id: string };
async function save(q: RbacQuery, { table, key, id }: Target, choice: ViewerAccessChoice, actor: string | null, now: number): Promise<void> {
  if (choice === "inherit") await q(`DELETE FROM ${table} WHERE ${key}=$1`, [id]);
  else await q(`INSERT INTO ${table}(${key},access,updated_by,updated_at) VALUES($1,$2,$3,$4)
    ON CONFLICT(${key}) DO UPDATE SET access=excluded.access,updated_by=excluded.updated_by,updated_at=excluded.updated_at`, [id, choice, actor, now]);
}
export const saveSiteViewerAccess = (q: RbacQuery, id: string, choice: ViewerAccessChoice, actor: string | null, now: number) =>
  save(q, { table: "site_viewer_access", key: "site_id", id }, choice, actor, now);
export const saveTenantViewerAccess = (q: RbacQuery, id: string, choice: ViewerAccessChoice, actor: string | null, now: number) =>
  save(q, { table: "tenant_viewer_access", key: "tenant_id", id }, choice, actor, now);
