import { bulkSharingPolicy, type BulkSharingChanges, type BulkSharingItem } from "@reslope/contracts/bulk-sharing";
import type { ScopeSettings, SharingImpact, SharingPolicy } from "@reslope/contracts/sharing-policy";
import { recordedApi, type Call } from "./recorded-api";

const policy = (audience: SharingPolicy["audience"], comments = true): SharingPolicy => ({ audience, comments });
const conflict: [number, unknown] = [409, { error: "Settings changed. Review the new preview." }];

/** An in-memory API for a folder, a move, a bulk change and the sharing defaults. */
export function folderSharingApi() {
  let scope: ScopeSettings, sites: BulkSharingItem[], revision: number, organization: boolean;
  let defaults: { policy: SharingPolicy; tenantPolicy: SharingPolicy; inherited: boolean };
  let tenant: { id: string; name: string; disabledAt: number | null } | null;
  function restart() {
    revision = 1;
    organization = true;
    scope = { canSelectOrganization: true, enabled: true, revision: 1, policy: policy("tenant"), url: "/c/folder-token", name: "Launch",
      folderId: "f1", eligible: 3, following: 2, custom: 1, folders: 0, excluded: 1 };
    sites = [["pricing", "Pricing and plans", "folder"], ["report", "Quarterly report", "manual"]].map(([slug, title, source]) => ({ slug, title,
      source: source as BulkSharingItem["source"], sourceId: null, sourceName: null, revision: 1, pending: false, policy: policy("tenant"), requestedPolicy: null, after: policy("tenant"), changed: false }));
    defaults = { policy: policy("login"), tenantPolicy: policy("login"), inherited: true };
    tenant = { id: "t1", name: "Sample Workspace", disabledAt: null };
  }
  const impact = (after: SharingPolicy, source: SharingImpact["source"]): SharingImpact[] => sites.map(({ slug, title, policy: before }) => ({ slug, title,
    tenantName: "Sample Workspace", before, after, source, sourceName: source === "folder" ? scope.name : null, changed: true }));

  function answer({ method, path, body }: Call): [number, unknown] {
    const confirmation = `preview-${revision}`, stale = body?.confirmation && body.confirmation !== confirmation;
    if (path === "/api/v1/me/sharing/scopes") {
      if (method === "GET") return [200, scope];
      if (stale) return conflict;
      const enabled = body!.enabled as boolean, next = body!.policy as SharingPolicy;
      const preview = { confirmation, items: impact(enabled ? next : policy("login"), enabled ? "folder" : "default"), excluded: scope.excluded, unchanged: 1,
        scope: { enabled: scope.enabled, revision: scope.revision },
        requiresConfirmation: !scope.enabled || !enabled || Boolean(body!.deleteFolder) || next.audience !== scope.policy.audience };
      if (body!.confirmation) {
        revision++;
        scope = { ...scope, enabled, policy: next, revision: scope.revision + 1, url: enabled ? "/c/folder-token" : null };
      }
      return [200, preview];
    }
    if (path === "/api/v1/me/sharing/move") {
      if (stale) return conflict;
      const items = body!.folderId === "f1" ? impact(scope.policy, "folder") : [];
      return [200, { confirmation, items, excluded: 0, unchanged: sites.length - items.length }];
    }
    if (path === "/api/v1/me/sharing/batch") {
      const snapshot = `snapshot-${revision}`, changes = body!.changes as BulkSharingChanges;
      if (stale || (body!.expectedSnapshot && body!.expectedSnapshot !== snapshot)) return conflict;
      const items = sites.map(site => ({ ...site, after: bulkSharingPolicy(site.policy, changes), changed: true }));
      if (body!.confirmation) sites = items.map(site => ({ ...site, policy: site.after }));
      return [200, { snapshot, confirmation, items, canSelectOrganization: organization, updated: items.length, pending: 0, unchanged: 0 }];
    }
    if (path === "/api/v1/me/sharing/preferences" || path.endsWith("/sharing-defaults")) {
      if (method === "GET") return [200, { ...defaults, defaultTenant: tenant }];
      const next = (path.endsWith("/sharing-defaults") ? body : body!.policy) as SharingPolicy | null;
      defaults = { ...defaults, policy: next ?? defaults.tenantPolicy, inherited: !next };
      return [200, defaults];
    }
    return [404, {}];
  }

  return {
    ...recordedApi(answer, restart),
    setup(change: { scope?: Partial<ScopeSettings>; sites?: Partial<BulkSharingItem>[]; organization?: boolean; tenant?: typeof tenant; defaults?: Partial<typeof defaults> }) {
      Object.assign(scope, change.scope);
      Object.assign(defaults, change.defaults);
      change.sites?.forEach((site, index) => Object.assign(sites[index], site));
      if (change.tenant !== undefined) tenant = change.tenant;
      organization = change.organization ?? organization;
    },
    /** Someone else changes the same settings, so earlier previews no longer apply. */
    changeElsewhere() {
      revision++;
      scope = { ...scope, revision: scope.revision + 1 };
    },
  };
}
