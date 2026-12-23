import { rbacQuery } from "@/lib/db";
import { isSecureRequest } from "@/lib/http";
import { tenantActive } from "@/lib/rbac-access";
import { passcodeProofExpiry, provePasscode, readMainPasscode, revealMainPasscode, type MainPasscode } from "@/lib/sharing/passcodes";
import { mainSharingActive } from "@/lib/main-link";
import type { Site } from "@/lib/types";

const cookiePrefix = (request: Request, siteId: string) => `${isSecureRequest(request) ? "__Host-" : ""}ah_main_${siteId}=`;
const proofSubject = (siteId: string, passcode: Pick<MainPasscode, "id">) => `main-passcode-cookie-v1|${siteId}|${passcode.id}`;

export const managedMainPasscode = (siteId: string) => revealMainPasscode(rbacQuery, siteId);

export async function activeMainPasscode(site: Site): Promise<MainPasscode | null> {
  if (site.deletedAt || site.takenDownAt || !await tenantActive(site.tenantId) || !await mainSharingActive(site)) return null;
  const asks = await rbacQuery("SELECT site_id FROM site_sharing_state WHERE site_id=$1 AND audience='passcode'", [site.id]);
  return asks.length ? readMainPasscode(rbacQuery, site.id) : null;
}

export async function mainPasscodeCookie(request: Request, site: Site, passcode: MainPasscode): Promise<string> {
  const { proof, maxAge } = await provePasscode(rbacQuery, proofSubject(site.id, passcode), Date.now());
  return `${cookiePrefix(request, site.id)}${proof}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecureRequest(request) ? "; Secure" : ""}`;
}

export async function admittedMainPasscode(request: Request, site: Site): Promise<MainPasscode | null> {
  const prefix = cookiePrefix(request, site.id);
  const proofs = (request.headers.get("cookie") ?? "").split(";").map(part => part.trim()).filter(part => part.startsWith(prefix));
  if (proofs.length !== 1) return null;
  const passcode = await activeMainPasscode(site);
  if (!passcode) return null;
  const until = await passcodeProofExpiry(rbacQuery, proofs[0].slice(prefix.length), proofSubject(site.id, passcode), Date.now());
  return until === null ? null : passcode;
}

export async function mainPasscodeRole(request: Request, site: Site): Promise<"commenter" | "viewer" | null> {
  if (!await admittedMainPasscode(request, site)) return null;
  const commenting = await rbacQuery("SELECT site_id FROM site_sharing_state WHERE site_id=$1 AND comments=1", [site.id]);
  return commenting.length ? "commenter" : "viewer";
}
