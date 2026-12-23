import type { AdminSiteRow, Site } from "@/lib/types";

export function adminSite(row: AdminSiteRow | Site) {
  const { editToken: _e, anonOwnerId, ...rest } = row as AdminSiteRow;
  void _e;
  return { ...rest, anonymous: !("ownerId" in row && row.ownerId) , hasAnonymousOwner: Boolean(anonOwnerId) };
}
