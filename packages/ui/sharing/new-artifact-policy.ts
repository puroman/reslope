import type { ScopeSettings, SharingPolicy } from "@reslope/contracts/sharing-policy";
import type { createJsonRequest } from "../http";

export type Defaults = { policy: SharingPolicy; tenantPolicy: SharingPolicy; inherited: boolean; revision?: string };
type Workspace = { id: string; name: string; disabledAt: number | null };
export const PREFERENCES = "/api/v1/me/sharing/preferences";

/** Who can open what this person publishes next: a shared library decides first, then the person's own default.
    Null without a workspace to publish in. */
export async function readNewArtifactPolicy(json: ReturnType<typeof createJsonRequest>, signal?: AbortSignal) {
  const [library, { defaultTenant: workspace, tenants }] = await Promise.all([
    json<ScopeSettings>("/api/v1/me/sharing/scopes", { signal }),
    json<{ defaultTenant: Workspace | null; tenants: unknown[] }>(PREFERENCES, { signal }),
  ]);
  if (!workspace || workspace.disabledAt !== null) return null;
  const own = library.enabled ? null : await json<Defaults>(`${PREFERENCES}?tenantId=${encodeURIComponent(workspace.id)}`, { signal });
  return { workspace, several: tenants.length > 1, own, policy: own?.policy ?? library.policy };
}
