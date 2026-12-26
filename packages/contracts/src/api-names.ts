// The API says "site" and "tenant" in places where people see an artifact and a workspace. In 0.4 an answer has the
// old and the new name together, and a request may use either. Issue 85 lists what goes when the old names do.

export const NEW_NAMES: Readonly<Record<string, string>> = {
  site: "artifact", sites: "artifacts", siteId: "artifactId", siteIds: "artifactIds", siteTitle: "artifactTitle",
  siteCount: "artifactCount", site_count: "artifact_count", anonymousSites: "anonymousArtifacts", deletedSites: "deletedArtifacts",
  pinnedSites: "pinnedArtifacts", takenDownSites: "takenDownArtifacts", sitesFiled: "artifactsFiled", sitesSkipped: "artifactsSkipped",
  tenantId: "workspaceId", tenant_id: "workspace_id", tenantName: "workspaceName", tenantPolicy: "workspacePolicy",
  tenants: "workspaces", defaultTenant: "defaultWorkspace",
};

/**
 * Fields whose content keeps the old names. In the first six, the keys are the slugs of artifacts or names that an
 * author chose. A comment's scope goes back to the server as it came, and released apps refuse one with other fields.
 */
export const KEPT = ["assign", "byId", "capabilities", "cards", "permissions", "states", "discussion", "scope", "space"];

/** The addresses whose answers have an old name. Every other answer, such as an artifact's own data, passes untouched. */
const ANSWERS = /^\/api\/v1\/(?:admin\/(?:artifacts|overview|users)|anonymous-feed|artifacts\/[^/]+\/(?:rollback|sharing|versions|views)|authorization\/resources|collections|explore|feed|me\/(?:adopt|artifacts|folders\/import|sharing)|notifications|workspaces)(?=\/|$)|^\/api\/v1\/artifacts$/;
/** The addresses that take an old name in the body or the query. */
const REQUESTS = /^\/api\/v1\/(?:admin\/users\/[^/]+\/workspace|me\/adopt|me\/sharing\/preferences)$/;

export const answersOldNames = (path: string) => ANSWERS.test(path);
export const takesOldNames = (path: string) => REQUESTS.test(path);

/** Puts the new name beside every old one. */
export function withNewNames(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withNewNames);
  if (value === null || typeof value !== "object") return value;
  const named: Record<string, unknown> = {};
  for (const [name, content] of Object.entries(value)) {
    named[name] = KEPT.includes(name) ? content : withNewNames(content);
    const next = Object.hasOwn(NEW_NAMES, name) && NEW_NAMES[name];
    if (next && !Object.hasOwn(value, next)) named[next] = named[name];
  }
  return named;
}

/** The same entries under the old names, or null if both names are there and differ. */
export function withOldNames(entries: [string, unknown][]): [string, unknown][] | null {
  const old = new Map(Object.entries(NEW_NAMES).map(([before, now]) => [now, before]));
  const named = new Map(entries.filter(([name]) => !old.has(name)));
  for (const [name, content] of entries) {
    const before = old.get(name);
    if (!before) continue;
    if (named.has(before) && JSON.stringify(named.get(before)) !== JSON.stringify(content)) return null;
    named.set(before, content);
  }
  return [...named];
}
