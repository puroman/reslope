import type { SharingPolicy, SharingState } from "./sharing-policy";

export interface BulkSharingChanges { audience?: "private" | "tenant" | "login" | "anyone"; comments?: boolean; listInDiscover?: boolean }
export interface BulkSharingItem extends SharingState {
  slug: string;
  title: string;
  requestedPolicy: SharingPolicy | null;
  after: SharingPolicy;
  changed: boolean;
}
export interface BulkSharingPreview {
  snapshot: string;
  confirmation: string;
  items: BulkSharingItem[];
  canSelectOrganization: boolean;
  updated: number;
  pending: number;
  unchanged: number;
  applied?: boolean;
}

/** The policy after a bulk change. Opening to anyone keeps a Discover listing unless the change says otherwise. */
export function bulkSharingPolicy(policy: SharingPolicy, changes: BulkSharingChanges): SharingPolicy {
  const { audience = policy.audience, comments = policy.comments, listInDiscover = policy.audience === "public" } = changes;
  return { audience: changes.audience === "anyone" && listInDiscover ? "public" : audience, comments };
}

/** How many of the artifacts stop following a folder, open to anyone or leave Discover. */
export function bulkSharingEffects(items: BulkSharingItem[], changes: BulkSharingChanges): { detach: number; anyone: number; unlist: number } {
  const effects = { detach: 0, anyone: changes.audience === "anyone" ? items.length : 0, unlist: 0 };
  for (const { source, policy, requestedPolicy } of items) {
    const before = requestedPolicy ?? policy, after = bulkSharingPolicy(before, changes);
    if (before.audience === after.audience && before.comments === after.comments) continue;
    if (source === "folder" || source === "all") effects.detach++;
    if (before.audience === "public" && after.audience !== "public") effects.unlist++;
  }
  return effects;
}
