import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import type { QuotaOwner } from "@/lib/metadata-model";
import { readOwnerUsage } from "@/lib/quota-usage";
import { policy } from "@/lib/settings";
import type { Site } from "@/lib/types";
import { assertRoomFor, type Demand } from "@/lib/uploads/quota";

export function quotaOwnerFor({ ownerId, anonOwnerId }: { ownerId?: string | null; anonOwnerId?: string | null }): QuotaOwner | null {
  if (ownerId) return { userId: ownerId };
  return anonOwnerId ? { anonId: anonOwnerId } : null;
}

/** Sites from before accounts existed belong to nobody and have no limit. */
export async function assertQuotaRoom(owner: QuotaOwner | null, demand: Demand, q = rbacQuery): Promise<void> {
  if (!owner) return;
  const { sitesPerUser, bytesPerUser, sitesPerAnon, bytesPerAnon } = policy.quota;
  const allowed = owner.userId ? { sites: sitesPerUser, bytes: bytesPerUser } : { sites: sitesPerAnon, bytes: bytesPerAnon };
  await assertRoomFor(demand, allowed, owner.userId ? "account" : "browser", () => readOwnerUsage(q, owner));
}

export function anonymousExpiresAt(site: Pick<Site, "ownerId" | "anonOwnerId" | "createdAt" | "updatedAt" | "deletedAt">): number | null {
  if (site.ownerId || !site.anonOwnerId || site.deletedAt) return null;
  const trial = config.hostedTrialMs;
  if (trial) return site.createdAt + trial;
  const lifetime = policy.anonSiteTtlMs;
  return lifetime ? site.updatedAt + lifetime : null;
}
