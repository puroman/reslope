import { bulkSharingPolicy, type BulkSharingChanges, type BulkSharingPreview } from "@reslope/contracts/bulk-sharing";
import { canSelectOrganization, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { toSite } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Site } from "@/lib/types";
import { SharingRuleError } from "./links";
import { readMainLink } from "./main";
import { fingerprint } from "./scopes";

export interface BulkContext {
  userId: string;
  /** `applying` is set once the change is certain, when an administrator's reason goes on record. */
  assertMayShare(site: Site, applying: boolean): Promise<void>;
  setByHand(site: Site, policy: SharingPolicy): Promise<void>;
}
export interface BulkRequest { slugs: string[]; changes: BulkSharingChanges; expectedSnapshot?: string; confirmation?: string }

/** Previews one change to several artifacts, or applies it to all of them when `confirmation` names the current preview. */
export async function changeInBulk(q: RbacQuery, { slugs, changes, expectedSnapshot, confirmation }: BulkRequest, context: BulkContext): Promise<BulkSharingPreview> {
  if (new Set(slugs).size !== slugs.length) throw new SharingRuleError("Duplicate sites");
  const [user] = await q("SELECT tenant_id FROM users WHERE id=$1", [context.userId]), viewerTenant = user?.tenant_id as string | undefined;
  const targets = [];
  for (const slug of [...slugs].sort()) { // Sorted, so a preview holds whatever order the artifacts were picked in.
    const [row] = await q("SELECT s.* FROM sites s JOIN tenants t ON t.id=s.tenant_id WHERE s.slug=$1 AND s.deleted_at IS NULL AND t.disabled_at IS NULL", [slug]);
    if (!row) throw new SharingRuleError("Site not found", 404);
    const site = toSite(row);
    if (!site.ownerId) throw new SharingRuleError("Account-owned sites are required", 403);
    await context.assertMayShare(site, false);
    const state = await readMainLink(q, site), after = bulkSharingPolicy(state.policy, changes);
    targets.push({ site, state, after, changed: state.policy.audience !== after.audience || state.policy.comments !== after.comments });
  }
  const organization = targets.every(({ site }) => canSelectOrganization(viewerTenant, site.tenantId));
  if (changes.audience === "tenant" && !organization) throw new SharingRuleError("Organization access is unavailable for the selected sites");

  const snapshot = fingerprint({ user: context.userId, organization, targets: targets.map(({ site, state }) =>
    [site.id, site.ownerId, site.tenantId, site.updatedAt, site.currentVersionId, state]) });
  const current = fingerprint({ snapshot, changes });
  if ((expectedSnapshot && expectedSnapshot !== snapshot) || (confirmation && confirmation !== current))
    throw new SharingRuleError("Sharing settings changed. Refresh before applying your changes.", 409);
  const preview: BulkSharingPreview = {
    snapshot, confirmation: current, canSelectOrganization: organization,
    items: targets.map(({ site, state, after, changed }) => ({ slug: site.slug, title: site.title, ...state, requestedPolicy: null, after, changed })),
    updated: 0, pending: 0, unchanged: 0,
  };
  if (!confirmation) return preview;
  const changed = targets.filter(target => target.changed);
  for (const { site, after } of changed) {
    await context.assertMayShare(site, true);
    await context.setByHand(site, after);
  }
  return { ...preview, updated: changed.length, unchanged: targets.length - changed.length, applied: true };
}
