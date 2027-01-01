import type { SharingPolicy } from "./sharing-policy";
import type { Visibility } from "./shares";

export type ShareRole = "viewer" | "commenter" | "editor" | "site-admin";
export type EffectiveShareRole = ShareRole | "owner" | "tenant-admin";

export interface SharePerson {
  id: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
}

export interface ShareAccess {
  inheritedRole: EffectiveShareRole | null;
  opensMainLink: boolean;
}

export interface ShareBinding {
  id: string;
  subject: { type: "user" | "tenant" | "everyone"; id?: string };
  subjectName: string | null;
  roleId: ShareRole;
  revision: number;
  canEdit: boolean;
  person: SharePerson | null;
  access: ShareAccess | null;
}

export interface ShareMemberResult {
  person: SharePerson;
  binding: ShareBinding | null;
  access: ShareAccess;
}

export interface SharePanelData {
  siteId: string;
  viewerId: string | null;
  appMember?: boolean;
  appInvitations?: { id: string; email: string; joined: boolean; token?: string; expiresAt?: number }[];
  canInviteToApp?: boolean;
  owner: SharePerson | null;
  visibility: Visibility;
  audience: SharingPolicy["audience"];
  canManageSharing: boolean;
  canManageMembers: boolean;
  canManageAdmins: boolean;
  canReadAudit: boolean;
  requiresManagementReason: boolean;
  bindings: ShareBinding[];
  bindingCount: number;
  nextCursor: string | null;
}
