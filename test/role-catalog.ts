import { PERMISSIONS, type Permission, type ResourceRole } from "@/lib/rbac";

const reading: Permission[] = ["site.read", "site.data.read"];
const participation: Permission[] = [
  "comment.read", "comment.create", "comment.reply",
  "comment.editOwn", "comment.deleteOwn", "comment.resolveOwn",
];

// Keep the expected grants independent of the product's editor policy.
const editing: Permission[] = [
  "comment.resolve", ...reading, "site.data.write", "site.content.edit",
  "site.history.read", "site.source.export", ...participation,
  "site.rename", "site.version.rollback", "site.version.official.manage",
  "site.lifecycle.manage", "site.sharing.manage", "site.members.manage",
  "site.audit.read", "comment.moderate", "comment.aggregate",
];

export const ROLE_PERMISSIONS: Record<ResourceRole, readonly Permission[]> = {
  "platform-admin": PERMISSIONS,
  "tenant-admin": PERMISSIONS.filter(name => !name.startsWith("platform.")),
  "tenant-member": ["site.create", "site.data.read", "site.data.write"],
  owner: [...editing, "site.publish", "site.admins.manage", "site.delete", "site.owner.transfer"],
  "site-admin": [...editing, "site.publish"],
  editor: editing,
  commenter: [...reading, ...participation],
  viewer: reading,
};
