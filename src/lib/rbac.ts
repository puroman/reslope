export const ANONYMOUS_TENANT = "anonymous", INIT_TENANT = "init";
export type Tenant = { id: string; name: string; disabledAt: number | null };
export type TenantRole = "member" | "admin";
export type ShareMode = "comment" | "edit" | "view";
type Collaborator = "viewer" | "commenter" | "editor";
export type SiteRole = Collaborator | "admin";
export type ResourceRole = Collaborator | "site-admin" | "owner" | `tenant-${TenantRole}` | "platform-admin";

// Keep the order stable for callers that display the full catalogue.
export const PERMISSIONS = [
  "platform.tenants.manage", "platform.users.manage", "site.create",
  "tenant.manage", "tenant.members.manage",
  "site.read", "site.data.read", "site.data.write", "site.content.edit", "site.history.read",
  "site.rename", "site.version.rollback", "site.version.official.manage", "site.lifecycle.manage",
  "site.publish", "site.sharing.manage", "site.members.manage", "site.admins.manage",
  "site.delete", "site.owner.transfer", "site.audit.read", "site.source.export",
  "comment.read", "comment.create", "comment.reply", "comment.editOwn", "comment.deleteOwn",
  "comment.resolveOwn", "comment.resolve", "comment.moderate", "comment.aggregate",
] as const;
export type Permission = typeof PERMISSIONS[number];

// What the main link adds for signed-in viewers when they may edit. Old versions, the title, sharing and deleting stay out.
export const VIEWER_EDIT_PERMISSIONS: readonly Permission[] = ["site.content.edit", "site.source.export"];

// Only a permanent editor gets these grants. An edit link excludes them.
export const EDITOR_MANAGEMENT_PERMISSIONS: readonly Permission[] = [
  "site.rename", "site.version.rollback", "site.version.official.manage",
  "site.lifecycle.manage", "site.sharing.manage", "site.members.manage",
  "site.audit.read", "comment.moderate", "comment.aggregate",
];
