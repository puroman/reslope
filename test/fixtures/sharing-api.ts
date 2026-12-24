import type { ShareAccess, ShareBinding, SharePanelData, SharePerson, ShareRole } from "@reslope/contracts/share-panel";
import type { DocumentSharingState, MainDiscussion } from "@reslope/ui/sharing/main-sharing-model";
import type { ShareListItem } from "@reslope/ui/sharing/share-model";
import { recordedApi, type Call } from "./recorded-api";

const person = (id: string, name: string): SharePerson => ({ id, name, email: `${id}@example.test`, avatarUrl: null });
export const PEOPLE = [person("ada", "Ada Berg"), person("ben", "Ben Cole"), person("cleo", "Cleo Diaz"), person("dana", "Dana Evans")];
const binding = (who: SharePerson, roleId: ShareRole, revision = 1): ShareBinding => ({ id: `grant-${who.id}`, roleId, revision, canEdit: true,
  subject: { type: "user", id: who.id }, subjectName: who.name, person: who, access: null });

const NOW = Date.now(), DAY = 86_400_000;
export const shareLink = (id: string, change: Partial<ShareListItem> = {}): ShareListItem => ({ id, revision: 1, source: "manual", mode: "view", versionId: null,
  policy: "login", label: null, hasPasscode: false, createdAt: NOW - 3 * DAY, expiresAt: null, revokedAt: null, status: "live",
  grants: [], url: `https://reslope.example/v/${id}`, ...change });

/** An in-memory sharing API for one artifact owned by Ada. Tests can hold, refuse and inspect its calls. */
export function sharingApi() {
  let panel: SharePanelData, main: DocumentSharingState, comments: MainDiscussion;
  let links: ShareListItem[], views: object[];
  function reset() {
    links = [shareLink("client", { label: "Client review", mode: "comment", expiresAt: NOW + 7 * DAY })];
    views = [];
    comments = { mainPolicy: "login", readerAccess: true };
    main = { policy: { audience: "tenant", comments: true }, source: "manual", sourceId: null, sourceName: null, revision: 1, pending: false,
      passcode: null, organization: { name: "Sample Workspace", canSelect: true }, links: 1, members: 2, canStop: true,
      follow: { policy: { audience: "public", comments: true }, source: "folder", sourceId: "f1", sourceName: "Launch" } };
    panel = { siteId: "site", viewerId: "ada", owner: PEOPLE[0], visibility: "private", audience: "tenant",
      canManageSharing: true, canManageMembers: true, canManageAdmins: true, canReadAudit: true, requiresManagementReason: false,
      bindings: [binding(PEOPLE[1], "editor"), binding(PEOPLE[2], "viewer")], bindingCount: 2, nextCursor: null };
  }
  const access = (id: string): ShareAccess => ({ inheritedRole: id === "cleo" ? "tenant-admin" : null, opensMainLink: panel.audience !== "private" && panel.audience !== "passcode" });

  function answer({ method, path, query, body, reason }: Call): [number, unknown] {
    const allowed = !panel.requiresManagementReason || Boolean(reason);
    if (path === "/api/v1/authorization/bindings") {
      const { subject, roleId } = body as { subject: { id: string }; roleId: ShareRole };
      const added = binding(PEOPLE.find(row => row.id === subject.id)!, roleId);
      panel.bindings.push(added);
      return [200, added];
    }
    if (path.startsWith("/api/v1/authorization/bindings/")) {
      const index = panel.bindings.findIndex(row => row.id === decodeURIComponent(path.split("/").at(-1)!));
      if (index < 0 || panel.bindings[index].revision !== body!.expectedRevision) return [409, { error: "Access changed" }];
      if (method === "DELETE") return [200, panel.bindings.splice(index, 1)[0]];
      panel.bindings[index] = { ...panel.bindings[index], roleId: body!.roleId as ShareRole, revision: panel.bindings[index].revision + 1 };
      return [200, panel.bindings[index]];
    }
    if (path === "/api/v1/users/search") return [200, { users: PEOPLE.filter(row => row.name!.toLowerCase().includes(query.get("q")!.toLowerCase()))
      .map(({ id, name, email }) => ({ id, displayName: name, email })) }];
    const resource = path.split("/")[5];
    if (resource === "comment-settings") {
      if (method === "PATCH") {
        comments = { ...comments, ...body };
        main = { ...main, policy: { ...main.policy, comments: comments.mainPolicy !== "off" }, source: "manual", revision: main.revision + 1 };
      }
      return [200, comments];
    }
    if (resource === "main-sharing") {
      if (!allowed) return [403, { error: "Reason required" }];
      if (method === "GET") return [200, main];
      if (body!.expectedRevision !== main.revision) return [409, { error: "Sharing changed" }];
      const policy = body!.action === "custom" ? body!.policy as DocumentSharingState["policy"]
        : body!.action === "stop" ? { audience: "private" as const, comments: false }
          : body!.action === "follow" ? main.follow!.policy : main.policy;
      main = { ...main, policy, revision: main.revision + 1, passcode: policy.audience === "passcode" ? `code-${main.revision}` : null };
      panel.audience = policy.audience;
      if (policy.comments !== (comments.mainPolicy !== "off")) comments = { ...comments, mainPolicy: policy.comments ? "login" : "off" };
      return [200, { policy, source: main.source, sourceId: null, sourceName: null, revision: main.revision, pending: false, passcode: main.passcode }];
    }
    if (resource === "sharing") {
      if (method === "PUT" && main.viewerAccess) {
        const choice = body!.viewerAccess as typeof main.viewerAccess.choice;
        main.viewerAccess = { ...main.viewerAccess, choice, effective: choice === "inherit" ? main.viewerAccess.inherited : choice };
        return [200, { viewerAccess: main.viewerAccess }];
      }
      const term = query.get("q")?.toLowerCase();
      if (term !== undefined) return [200, { members: PEOPLE.filter(row => row.name!.toLowerCase().includes(term)).map(row => ({
        person: row, binding: panel.bindings.find(item => item.subject.id === row.id) ?? null, access: access(row.id) })) }];
      return [200, { ...panel, bindings: panel.bindings.map(row => ({ ...row, access: access(row.subject.id!) })), bindingCount: panel.bindings.length,
        canManageSharing: panel.canManageSharing && allowed, canManageMembers: panel.canManageMembers && allowed }];
    }
    if (resource === "shares") return answerLinks(method, path.split("/").slice(6), body);
    if (resource === "views") return [200, { views, summary: { windowMs: 7 * DAY, opens: views.length, uniqueViewers: views.length, lastViewedAt: views.length ? NOW - 60_000 : null } }];
    if (resource === "versions") return [200, { versions: [{ id: "v2", number: 2, createdAt: NOW - DAY, official: true }, { id: "v1", number: 1, createdAt: NOW - 2 * DAY }] }];
    return [404, {}];
  }

  function answerLinks(method: string, [id, part]: string[], body: Call["body"]): [number, unknown] {
    if (method === "GET") return [200, { shares: links }];
    const guest = ({ userId, email }: { userId?: string; email?: string }) => {
      const known = PEOPLE.find(row => row.id === userId || row.email === email);
      return { userId: known?.id ?? null, email: known?.email ?? email ?? null, displayName: known?.name ?? null, pending: !known };
    };
    const terms = ({ expiresInDays, grants, ...rest }: Record<string, unknown>, before?: ShareListItem) => ({ ...rest,
      ...(expiresInDays === undefined ? {} : { expiresAt: expiresInDays ? NOW + Number(expiresInDays) * DAY : null }),
      ...(grants ? { grants: (grants as { userId?: string }[]).map(guest) } : {}),
      ...(rest.policy ? { hasPasscode: rest.policy === "passcode" } : before ? {} : { policy: "login" }) });
    const code = (needed: boolean) => needed ? `CODE${links.length}${calls.length}` : null;
    if (method === "POST" && !id) {
      const made = shareLink(`new${links.length}`, terms(body!) as Partial<ShareListItem>);
      links = [made, ...links];
      return [201, { share: made, token: made.id, url: made.url, passcode: code(made.policy === "passcode") }];
    }
    const index = links.findIndex(row => row.id === id), found = links[index];
    if (part === "grants") {
      const grant = guest(body!);
      links[index] = { ...found, grants: [...found.grants, grant], revision: (found.revision ?? 0) + 1 };
      return [200, { status: grant.pending ? "pending" : "linked", grant }];
    }
    if (method === "DELETE") { links[index] = { ...found, revokedAt: NOW, status: "revoked" }; return [200, { ok: true, id }]; }
    const { expectedRevision, ...change } = body!;
    if (found.revokedAt) return [409, { error: "Revoked", code: "share_revoked" }];
    if (expectedRevision !== found.revision) return [409, { error: "Changed", code: "share_revision_conflict", revision: found.revision }];
    links[index] = { ...found, ...terms(change, found) as Partial<ShareListItem>, revision: (found.revision ?? 0) + 1 };
    return [200, { share: links[index], passcode: code(change.policy === "passcode" && found.policy !== "passcode") }];
  }

  const { calls, writes, refuse, hold, handle, reset: start } = recordedApi(answer, reset);
  return {
    calls, writes, refuse, hold, handle, reset: start,
    setup(change: { panel?: Partial<SharePanelData>; main?: Partial<DocumentSharingState>; comments?: Partial<MainDiscussion>; links?: ShareListItem[]; views?: object[] }) {
      Object.assign(panel, change.panel);
      Object.assign(main, change.main);
      Object.assign(comments, change.comments);
      links = change.links ?? links;
      views = change.views ?? views;
    },
  };
}
