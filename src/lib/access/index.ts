import type { ResourceRole } from "@/lib/rbac";
import type { ShareRow, Site } from "@/lib/types";
import { readerVersionAllowed } from "@/lib/version-access";

export type CredentialSource = "account" | "operator" | "management" | "anonymous-cookie" | "anonymous-token" | "share" | "everyone" | "main" | "none";
export interface Authority {
  role: ResourceRole | null;
  source: CredentialSource;
  /** The main link lets this signed-in person edit the content, which their role alone does not. */
  viewerEdit?: true;
}
export type ReadAccess = "public" | "capability" | "share" | "admin";
export type ShareDenial = "notFound" | "needsLogin" | "notInvited" | "needsPasscode" | "wrongPasscode";

/** Someone at a share link. The caller has already matched the link itself. */
export interface LinkVisitor {
  userId: string | null;
  isGuest(): Promise<boolean>;
  isInvited(shareId: string): Promise<boolean>;
  /** Why the passcode is missing or wrong, or null when this visitor proved it. */
  passcodeDenial(): Promise<ShareDenial | null>;
}

/** What the caller knows about one person at one artifact. Answers must be current, never remembered across requests. */
export interface AccessFacts {
  signedIn: boolean;
  operator: boolean;
  creatorToken: boolean;
  creatorCookie: boolean;
  creatorRole: "owner" | "viewer";
  linkPresented: boolean;
  tenantActive(): Promise<boolean>;
  accountRole(): Promise<ResourceRole | null>;
  managementRole(): Promise<ResourceRole | null>;
  mainRole(): Promise<ResourceRole | null>;
  mainOpen(): Promise<boolean>;
  openToEveryone(): Promise<boolean>;
  isGuest(): Promise<boolean>;
  /** Whether the main link admits this account and its viewers may edit. */
  viewerEdit(): Promise<boolean>;
  link(): Promise<ShareRow | null>;
  moderator(): Promise<boolean>;
  readsHistory(role: ResourceRole | null): Promise<boolean>;
}

const NOBODY: Authority = { role: null, source: "none" };
const EVERYONE: Authority = { role: "viewer", source: "everyone" };
const RANK: (ResourceRole | null)[] = ["viewer", "commenter", "editor", "site-admin", "owner", "tenant-admin", "platform-admin"];

export function isLive(share: Pick<ShareRow, "revokedAt" | "expiresAt">, now = Date.now()): boolean {
  return share.revokedAt == null && (share.expiresAt == null || share.expiresAt > now);
}

/** Why a live link turns this visitor away, or null when it admits them. */
export async function linkDenial(share: Pick<ShareRow, "id" | "policy" | "passcodeHash">, visitor: LinkVisitor): Promise<ShareDenial | null> {
  switch (share.policy) {
    case "public": return null;
    case "login":
      if (!visitor.userId) return "needsLogin";
      return await visitor.isGuest() ? "notInvited" : null;
    case "people":
      if (!visitor.userId) return "needsLogin";
      return await visitor.isInvited(share.id) ? null : "notInvited";
    case "passcode": return share.passcodeHash ? visitor.passcodeDenial() : "needsPasscode";
    default: return "notFound";
  }
}

function linkRole(share: ShareRow, signedIn: boolean): ResourceRole {
  if (share.mode === "edit" && !share.versionId && signedIn) return "editor";
  return share.mode === "comment" ? "commenter" : "viewer";
}

async function ownAuthority(facts: AccessFacts): Promise<Authority> {
  const account = await facts.accountRole();
  if (account) return { role: account, source: "account" };
  if (!facts.signedIn && await facts.openToEveryone()) return EVERYONE;
  const main = await facts.mainRole();
  if (main) return { role: main, source: "main" };
  // Colleagues get an everyone grant through their account role; a guest reads like an anonymous visitor.
  return facts.signedIn && await facts.openToEveryone() && await facts.isGuest() ? EVERYONE : NOBODY;
}

/** The strongest role this person holds here, and where it comes from. */
export async function decideAuthority(site: Site, facts: AccessFacts): Promise<Authority> {
  if (site.deletedAt || !(await facts.tenantActive())) return NOBODY;
  if (facts.operator) return { role: "platform-admin", source: "operator" };
  const management = await facts.accountRole() === "owner" ? null : await facts.managementRole();
  if (management) return { role: management, source: "management" };
  if (facts.creatorToken) return { role: facts.creatorRole, source: "anonymous-token" };
  if (facts.creatorCookie) return { role: facts.creatorRole, source: "anonymous-cookie" };
  const own = await ownAuthority(facts), link = await facts.link();
  const shared = link && linkRole(link, facts.signedIn);
  const base: Authority = shared && RANK.indexOf(shared) > RANK.indexOf(own.role) ? { role: shared, source: "share" } : own;
  if (!facts.signedIn || RANK.indexOf(base.role) >= RANK.indexOf("editor") || site.takenDownAt) return base;
  return await facts.viewerEdit() && !await facts.isGuest() ? { ...base, viewerEdit: true } : base;
}

/** Whether this person may open the artifact at all, and on what ground. */
export async function decideRead(site: Site, facts: AccessFacts, known?: Authority): Promise<ReadAccess | null> {
  if (site.deletedAt || !(await facts.tenantActive())) return null;
  const { source } = known ?? await decideAuthority(site, facts);
  if (source === "management") return "admin";
  if (source === "account" || source === "operator" || source === "anonymous-cookie" || source === "anonymous-token") return "capability";
  if (!site.takenDownAt) {
    if (source === "everyone" || source === "main" || (site.visibility !== "private" && await facts.mainOpen())) return "public";
    if (source === "share") return "share";
  }
  return await facts.moderator() ? "admin" : null;
}

/** Which versions this person may open. A link narrows its visitor to that link's version unless they have their own access. */
export async function decideVersions(site: Site, facts: AccessFacts): Promise<(versionId: string) => boolean> {
  if (site.deletedAt || !(await facts.tenantActive())) return () => false;
  const account = await facts.accountRole();
  if (facts.creatorCookie || await facts.readsHistory(account) || await facts.managementRole()) return () => true;
  if (!facts.linkPresented) {
    const authority = await decideAuthority(site, facts);
    if (authority.source !== "share" && await facts.readsHistory(authority.role)) return () => true;
  }
  const link = await facts.link();
  if (link) {
    const direct = Boolean(account) || await facts.openToEveryone();
    return id => readerVersionAllowed(site, id, link.versionId) || (direct && readerVersionAllowed(site, id));
  }
  const readable = await decideRead(site, facts) != null;
  return id => readable && readerVersionAllowed(site, id);
}
