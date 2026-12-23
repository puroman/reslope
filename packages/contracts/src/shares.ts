export type Visibility = "private" | "unlisted" | "public";

export const SHARE_POLICIES = ["public", "login", "people", "passcode"] as const;
export type SharePolicy = typeof SHARE_POLICIES[number];
export const EXPIRY_DAYS: readonly number[] = [7, 30, 90];

export interface Share {
  id: string;
  siteId: string;
  versionId: string | null;
  revision?: number;
  label: string | null;
  source?: "manual" | "publish" | null;
  policy: SharePolicy;
  hasPasscode: boolean;
  mode: "view" | "comment" | "edit";
  createdAt: number;
  createdBy: string | null;
  createdAnonId: string | null;
  revokedAt: number | null;
  expiresAt: number | null;
}

export interface SiteOpen {
  siteId: string;
  shareId: string | null;
  viewedAt: number;
  userId: string | null;
  anonId: string | null;
  userAgent: string | null;
  ip: string | null;
}
