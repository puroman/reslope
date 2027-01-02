import { config } from "./config";
import { isGuestIdentity } from "./email-domain";
import { syncGuestMarker } from "./guest-markers";
import { memberSearchVariants } from "./member-search-variants";
import type { Row } from "./metadata-model";
import { INIT_TENANT } from "./rbac";

type Label = `directory.${"owned" | "tags" | "facets" | "page" | "scopes" | "pins"}`;
export type Value = string | number | Uint8Array | null;
export type RbacQuery = (sql: string, params?: readonly Value[], label?: Label) => Promise<Row[]>;
export type RbacTransaction = <T>(run: (q: RbacQuery) => Promise<T>) => Promise<T>;

export async function initializeUserTenant(query: RbacQuery, id: string) {
  const [assigned] = await query("UPDATE users SET tenant_id=$2 WHERE tenant_id IS NULL AND id=$1 RETURNING id", [id, INIT_TENANT]);
  if (assigned) {
    await query("INSERT INTO tenant_members (user_id,tenant_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, INIT_TENANT]);
  }
  const [row] = await query("SELECT email, email_verified FROM users WHERE id=$1", [id]);
  const identity = { email: row?.email as string | null, emailVerified: !!row?.email_verified };
  await syncGuestMarker(query, id, isGuestIdentity(identity, config.allowedEmailDomains));
}

function prefix(text: string) {
  return text.replace(/[\\%_]/g, "\\$&") + "%";
}

// Name variants never apply to email. Only a verified address may match the typed prefix.
function search(term: string, first: number, exactName: boolean, email: boolean) {
  const values = [term, ...memberSearchVariants(term)].map(prefix);
  const like = (field: string, index: number) => `LOWER(u.${field}) LIKE LOWER($${index}) ESCAPE '\\'`;
  const conditions = values.map((_, i) => like("display_name", first + i)).slice(exactName ? 0 : 1);
  if (email) conditions.push(`(u.email_verified AND ${like("email", first)})`);
  return { values, filter: "(" + conditions.join(" OR ") + ")" };
}

const eligible = "u.disabled_at IS NULL AND u.guest_since IS NULL";
export function searchTenantUsers(query: RbacQuery, term: string, viewerId: string, limit: number) {
  const { filter, values } = search(term, 3, false, true);
  return query(`SELECT u.* FROM users u WHERE ${eligible} AND ${filter}
    AND EXISTS (SELECT 1 FROM tenant_members candidate
      JOIN tenants t ON t.id=candidate.tenant_id AND t.disabled_at IS NULL
      JOIN tenant_members mine ON mine.tenant_id=t.id AND mine.user_id=$1
      JOIN users viewer ON viewer.id=mine.user_id AND viewer.guest_since IS NULL
      WHERE candidate.user_id=u.id)
    ORDER BY COALESCE(u.last_login_at,0) DESC,u.id LIMIT $2`, [viewerId, limit, ...values]);
}

export function artifactDirectoryPage(query: RbacQuery, tenant: string, viewer: string, cursor: string,
  limit: number, term?: string, includeEmail = false) {
  const match = term === undefined ? undefined : search(term, 5, true, includeEmail);
  return query(`SELECT u.* FROM tenant_members m JOIN users u ON u.id=m.user_id
    JOIN tenants t ON t.id=m.tenant_id WHERE m.tenant_id=$1 AND t.disabled_at IS NULL
    AND ${eligible} AND u.id>$3 ${match ? "AND " + match.filter : ""}
    AND EXISTS (SELECT 1 FROM users caller JOIN tenant_members mine ON caller.id=mine.user_id
      WHERE caller.id=$2 AND mine.tenant_id=$1 AND caller.guest_since IS NULL AND caller.disabled_at IS NULL)
    ORDER BY u.id LIMIT $4`, [tenant, viewer, cursor, limit, ...match?.values ?? []]);
}
