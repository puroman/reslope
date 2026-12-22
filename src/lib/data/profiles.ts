import type { RuntimeProfile } from "@reslope/contracts/artifact-data-runtime";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { rbacQuery } from "@/lib/db";
import { getUser } from "@/lib/db-accounts";
import { toUser } from "@/lib/metadata-model";
import { isGuestUser } from "@/lib/guest";
import { publicationPolicy } from "@/lib/publication-policy";
import { memberRole } from "@/lib/rbac-access";
import { artifactDirectoryPage } from "@/lib/rbac-store";
import { readableVersionFilter, shareTokenFromRequest } from "@/lib/share";
import type { User } from "@/lib/types";
import { opaqueViewerIds, type resolveRuntimeAdmission } from "./levels";

type Admission = NonNullable<Awaited<ReturnType<typeof resolveRuntimeAdmission>>>;
type Scopes = { profile: boolean; email: boolean };
const directoryPageSize = 100;
const searchLimit = 10;
const opaqueId = /^u_[\w-]{22}$/;

export async function identityScopes(
  { site, session }: Admission, current: CapabilityDeclaration, served: CapabilityDeclaration,
): Promise<Scopes | null> {
  if (!session || !current.user || !served.user) return null;
  const includes = (scope: "profile" | "email") =>
    Boolean(current.user?.scopes?.includes(scope) && served.user?.scopes?.includes(scope));
  return {
    profile: includes("profile"),
    email: includes("email") && !session.guest && !await isGuestUser(session.userId) &&
      Boolean(await memberRole(site.tenantId, session.userId)),
  };
}

function visibleAvatar(user: User): string {
  if (!user.avatarUrl) return "";
  try {
    const url = new URL(user.avatarUrl);
    const value = decodeURIComponent(user.avatarUrl);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
        value.includes(user.id) || (user.email && value.toLowerCase().includes(user.email.toLowerCase()))) return "";
    return url.href;
  } catch {
    return "";
  }
}

function profile(id: string, user: User, scopes: Scopes): RuntimeProfile {
  return {
    id,
    ...(scopes.profile && { name: user.displayName ?? "", avatarUrl: visibleAvatar(user) }),
    ...(scopes.email && { email: (user.emailVerified && user.email) || "" }),
  };
}

export async function ownProfile({ session, access }: Admission, scopes: Scopes): Promise<RuntimeProfile | null> {
  if (!session || !access.viewerId) return null;
  const user = await getUser(session.userId);
  return user && user.disabledAt === null ? profile(access.viewerId, user, scopes) : null;
}

export async function discoverProfiles(
  request: Request, { site, session, share, servedVersionId }: Admission, scopes: Scopes,
  lookup: { ids: string[] } | { query: string },
): Promise<(RuntimeProfile | null)[] | null> {
  if (!scopes.profile || !session || session.guest || await isGuestUser(session.userId) ||
      !await memberRole(site.tenantId, session.userId)) return null;
  const ids = "ids" in lookup ? lookup.ids : undefined;
  const term = "query" in lookup ? lookup.query.trim() : undefined;
  if (term !== undefined && term.length < 2) return [];
  const unresolved = new Set(ids?.filter(id => opaqueId.test(id)));
  if (ids && !unresolved.size) return ids.map(() => null);
  const derive = await opaqueViewerIds(site.tenantId);
  const results = new Map<string, RuntimeProfile>();
  const direct = new Request(new URL(request.url).origin);
  const current = await publicationPolicy.readerSite(direct, site);
  const directAllowed = await publicationPolicy.allowsRequestVersion(direct, current, current.currentVersionId);
  const token = share?.policy === "people" ? shareTokenFromRequest(request) : null;
  const linked = token ? new Request(direct.url, { headers: { "x-artifact-share": token } }) : null;

  let after = "";
  while (!request.signal.aborted) {
    const rows = await artifactDirectoryPage(rbacQuery, site.tenantId, session.userId, after, directoryPageSize, term, scopes.email);
    for (const row of rows) {
      const user = toUser(row);
      const id = derive(user.id);
      if (ids && !unresolved.delete(id)) continue;
      const candidate = { userId: user.id } as typeof session;
      if (!await isGuestUser(user.id) &&
          ((directAllowed && (await readableVersionFilter(direct, current, candidate))(current.currentVersionId)) ||
            (linked && (await readableVersionFilter(linked, site, candidate))(servedVersionId)))) {
        results.set(id, profile(id, user, scopes));
      }
      if (ids ? unresolved.size === 0 : results.size >= searchLimit) break;
    }
    if (rows.length < directoryPageSize || (ids ? unresolved.size === 0 : results.size >= searchLimit)) break;
    after = String(rows.at(-1)?.id);
  }
  return ids ? ids.map(id => results.get(id) ?? null) : [...results.values()];
}
