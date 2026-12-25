/** Everything an administrator can do that goes in the action log, by the thing it is done to. */
interface Actions {
  user: "enable" | "disable" | "default_tenant.change";
  site: "view" | "download" | "versions_view" | "access_view" | "access_change" | "assign_owner" | "take_down" | "restore" | "delete" | "undelete";
  /** What a server administrator did to a workspace. Its own record has the same names for these and the next two. */
  tenant: "create" | "update" | "member.change";
  authorization: "grant" | "revoke";
  sharing: "defaults" | "viewer-access";
  tags: "group_create" | "group_remove";
  settings: "update";
  maintenance: "backfill_text" | "expire_anonymous" | "prune_audit" | "purge_deleted" | "reconcile" | "sweep_uploads";
}
export type AdminAction = { [Area in keyof Actions]: `${Area}.${Actions[Area]}` }[keyof Actions];

/** "token" is the operator's API token. "system" is work the server starts itself. */
export type AdminActorKind = "user" | "token" | "system";

export interface AdminLogEntry {
  id: string;
  createdAt: number;
  action: AdminAction;
  actorKind: AdminActorKind;
  actorUserId: string | null;
  /** The personal token the person used, or null for a browser. */
  token: { id: string; name: string } | null;
  targetKind: "user" | "site" | "tenant" | "system";
  targetId: string;
  reason: string | null;
  ip: string | null;
}

type Count = "users" | "disabledUsers" | "sites" | "anonymousSites" | "takenDownSites" | "deletedSites" | "byteTotal";
export type AdminOverview = Record<Count, number>;

export type AdminSiteState = "live" | "taken_down" | "deleted";

export interface AdminSiteListItem {
  id: string;
  slug: string;
  title: string;
  kind: string;
  visibility: string;
  anonymous: boolean;
  ownerId: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  versionCount: number;
  byteTotal: number;
  updatedAt: number;
  takenDownAt: number | null;
  takenDownReason: string | null;
  deletedAt: number | null;
  /** When the files of a deleted site were removed. It cannot come back after that. */
  purgedAt: number | null;
}

export interface AdminUserListItem {
  id: string;
  displayName: string | null;
  email: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
  tenantId: string | null;
  memberships: { id: string; name: string }[];
  siteCount: number;
  byteTotal: number;
  lastLoginAt: number | null;
  disabledAt: number | null;
  disabledReason: string | null;
}
