import type { ScopeSettings, SharingImpact, SharingPolicy } from "@reslope/contracts/sharing-policy";
import { recordedApi, type Call } from "./recorded-api";

const policy = (audience: SharingPolicy["audience"], comments = true): SharingPolicy => ({ audience, comments });
const sites = [["pricing", "Pricing and plans"], ["report", "Quarterly report"]];
const conflict: [number, unknown] = [409, { error: "Settings changed. Review the new preview." }];

/** An in-memory API for deleting a folder, a move and the sharing defaults. */
export function folderSharingApi() {
  let scope: ScopeSettings, revision: number;
  let defaults: { policy: SharingPolicy; tenantPolicy: SharingPolicy; inherited: boolean };
  let tenant: { id: string; name: string; disabledAt: number | null } | null;
  function restart() {
    revision = 1;
    scope = { canSelectOrganization: true, enabled: true, revision: 1, policy: policy("tenant"), url: "/c/folder-token", name: "Launch",
      folderId: "f1", eligible: 3, following: 2, custom: 1, folders: 0, excluded: 1 };
    defaults = { policy: policy("login"), tenantPolicy: policy("login"), inherited: true };
    tenant = { id: "t1", name: "Sample Workspace", disabledAt: null };
  }
  const impact = (after: SharingPolicy, source: SharingImpact["source"]): SharingImpact[] => sites.map(([slug, title]) => ({ slug, title,
    tenantName: "Sample Workspace", before: policy("tenant"), after, source, sourceName: source === "folder" ? scope.name : null, changed: true }));

  function answer({ method, path, body }: Call): [number, unknown] {
    const confirmation = `preview-${revision}`, stale = body?.confirmation && body.confirmation !== confirmation;
    if (path === "/api/v1/me/sharing/summary") return [200, { sharedFolders: [], allShared: false }];
    if (path === "/api/v1/me/sharing/scopes") {
      if (method === "GET") return [200, scope];
      if (stale) return conflict;
      return [200, { confirmation, items: scope.enabled ? impact(policy("login"), "default") : [], excluded: scope.excluded, unchanged: 1,
        scope: { enabled: scope.enabled, revision: scope.revision }, requiresConfirmation: true }];
    }
    if (path === "/api/v1/me/folders") return [200, { folders: [{ id: "f1", name: scope.name }], assign: {} }];
    if (path === "/api/v1/me/sharing/move") {
      if (stale) return conflict;
      const items = body!.folderId === "f1" ? impact(scope.policy, "folder") : [];
      return [200, { confirmation, items, excluded: 0, unchanged: sites.length - items.length }];
    }
    if (path === "/api/v1/me/sharing/preferences") {
      if (method === "GET") return [200, { ...defaults, defaultTenant: tenant, tenants: tenant ? [tenant] : [] }];
      const next = body!.policy as SharingPolicy | null;
      defaults = { ...defaults, policy: next ?? defaults.tenantPolicy, inherited: !next };
      return [200, defaults];
    }
    return [404, {}];
  }

  return {
    ...recordedApi(answer, restart),
    setup(change: { scope?: Partial<ScopeSettings>; tenant?: typeof tenant; defaults?: Partial<typeof defaults> }) {
      Object.assign(scope, change.scope);
      Object.assign(defaults, change.defaults);
      if (change.tenant !== undefined) tenant = change.tenant;
    },
    /** Someone else changes the same folder, so earlier previews no longer apply. */
    changeElsewhere(change: Partial<ScopeSettings> = {}) {
      revision++;
      scope = { ...scope, ...change, revision: scope.revision + 1 };
    },
  };
}
