import { EDITOR_MANAGEMENT_PERMISSIONS, type Permission } from "@/lib/rbac";
import type { Actor, Site } from "@/lib/types";

interface Principal {
  operator: boolean;
  userId: string | null;
  anonId: string | null;
}

export function auditActor({ operator, userId, anonId }: Principal): Actor {
  if (operator) return { kind: "admin", userId: null, anonId: null };
  if (userId !== null) return { kind: "user", userId, anonId };
  return { kind: anonId ? "anon" : "legacy-token", userId, anonId: anonId || null };
}

export function linkPermissions(grants: Permission[]) {
  return grants.filter(code => !EDITOR_MANAGEMENT_PERMISSIONS.includes(code));
}

interface Conditions {
  operator: boolean;
  signedIn: boolean;
  writeScope: boolean;
  suspended: boolean;
}
const removed = "This site has been taken down by an administrator";
const login = "Please sign in first";
const noEdit = "You do not have edit access to this site";
const readOnly: Permission[] = ["site.read", "site.history.read", "site.source.export", "site.audit.read"];

export function refusal(person: Conditions, grants: Permission[], action: Permission, method: string) {
  if (!grants.includes(action)) {
    if (!person.signedIn && !person.operator) return login;
    return action === "site.content.edit" ? noEdit : "You do not have permission to perform this action on this report";
  }
  if (readOnly.includes(action) || ["GET", "HEAD", "OPTIONS"].includes(method)) return null;
  if (!person.writeScope) return "scope";
  return person.suspended ? removed : null;
}

export function capabilities(person: Conditions, site: Site, grants: Permission[], oidc: boolean, creator: boolean) {
  const allows = (code: Permission) => grants.includes(code);
  const write = (code: Permission) => person.writeScope && !person.suspended && allows(code);
  function reason() {
    if (person.suspended) return removed;
    if (allows("site.content.edit")) return null;
    if (!person.signedIn) return creator ? "Sign in and add this site to your account from your Account page" : login;
    return site.ownerId ? noEdit : "This site has no account owner; use the creating browser or ask an administrator to assign ownership";
  }
  return {
    canEditContent: write("site.content.edit"),
    canRename: write("site.rename"),
    canRollback: write("site.version.rollback"),
    canManageSharing: write("site.sharing.manage"),
    canManageLifecycle: write("site.lifecycle.manage"),
    canManageGrants: write("site.members.manage"),
    canManageAdmins: write("site.admins.manage"),
    canReadAudit: allows("site.audit.read"),
    canReadSource: allows("site.source.export"),
    canDelete: write("site.delete"),
    reason: reason(),
    needsLogin: oidc && !person.signedIn && !allows("site.content.edit"),
  };
}
