import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { AUDIENCE_LABELS, canSelectOrganization, type SharingPolicy } from "@reslope/contracts/sharing-policy";

type Audience = SharingPolicy["audience"];
export type MainAccess = "private" | "team" | "signed_in" | "unlisted" | "public" | "passcode";

export function teamAudience(siteTenantId: string): "tenant" | "login" {
  return canSelectOrganization(siteTenantId) ? "tenant" : "login";
}

export function accessOf(audience: Audience, siteTenantId: string): MainAccess {
  if (audience === "tenant") return "team";
  if (audience === "login") return teamAudience(siteTenantId) === "login" ? "team" : "signed_in";
  if (audience === "anyone") return "unlisted";
  return audience;
}

export async function audienceLabel(audience: Audience, siteTenantId: string): Promise<string> {
  if (audience === "tenant") {
    const [row] = await rbacQuery("SELECT name FROM tenants WHERE id=$1", [siteTenantId]);
    return row?.name ? `Members of ${String(row.name)}` : AUDIENCE_LABELS.tenant;
  }
  if (audience === "login" && config.allowedEmailDomains.length)
    return `People signed in with ${config.allowedEmailDomains.map((d) => `@${d}`).join(", ")}`;
  return AUDIENCE_LABELS[audience];
}

export async function accessSummary(audience: Audience, siteTenantId: string) {
  return { mainAudience: audience, access: accessOf(audience, siteTenantId), audienceLabel: await audienceLabel(audience, siteTenantId) };
}
