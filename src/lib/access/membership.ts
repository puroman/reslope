import type { ResourceRole, SiteRole, TenantRole } from "@/lib/rbac";

const strongestFirst: SiteRole[] = ["admin", "editor", "commenter", "viewer"];
export function strongestGrant(rows: { [column: string]: unknown }[]): ResourceRole | null {
  const roles = new Set(rows.map(row => row.role));
  const first = strongestFirst.find(role => roles.has(role));
  return first === "admin" ? "site-admin" : first ?? null;
}

export function assignable(resource: "site" | "tenant", subject: string, manageAdmins: boolean) {
  if (resource === "tenant") return subject === "user" ? ["tenant-admin"] : [];
  const roles = ["viewer", "commenter", "editor"];
  if (manageAdmins && subject !== "everyone") roles.push("site-admin");
  return roles;
}

export function membershipRefusal(role: TenantRole | null, active: boolean, disabled: boolean, guest: boolean) {
  if (!active || (role !== null && disabled)) return "Active tenant and account required";
  if (role !== null && guest) return "Guest accounts cannot be added to a tenant or made administrators";
  return null;
}
